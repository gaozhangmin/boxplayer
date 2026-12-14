import AppKit
import Metal
import QuartzCore

// Run against the extracted bundle's dylib. The host view must contain a
// drawable Metal layer, so decoding into an unrelated window cannot pass.
typealias Create = @convention(c) () -> OpaquePointer?
typealias Initialize = @convention(c) (OpaquePointer) -> CInt
typealias SetOption = @convention(c) (
    OpaquePointer, UnsafePointer<CChar>, UnsafePointer<CChar>
) -> CInt
typealias Command = @convention(c) (
    OpaquePointer, UnsafePointer<UnsafePointer<CChar>?>
) -> CInt
typealias GetProperty = @convention(c) (
    OpaquePointer, UnsafePointer<CChar>, CInt, UnsafeMutableRawPointer
) -> CInt

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data("macOS playback probe: \(message)\n".utf8))
    exit(1)
}

func symbol<T>(_ library: UnsafeMutableRawPointer, _ name: String, _: T.Type) -> T {
    guard let address = dlsym(library, name) else { fail("missing \(name)") }
    return unsafeBitCast(address, to: T.self)
}

func hasDrawable(in layer: CALayer?) -> Bool {
    if let metal = layer as? CAMetalLayer,
       metal.drawableSize.width > 1, metal.drawableSize.height > 1 {
        return true
    }
    return layer?.sublayers?.contains(where: hasDrawable) ?? false
}

func hasEmbeddedSurface(in view: NSView) -> Bool {
    hasDrawable(in: view.layer) || view.subviews.contains(where: hasEmbeddedSurface)
}

guard CommandLine.arguments.count == 3 else { fail("expected runtime library and Blu-ray sample paths") }
let libraryPath = CommandLine.arguments[1]
let sample = "bd://longest/\(CommandLine.arguments[2])"
// Hosted VMs without a Metal device can only run the preceding decode check.
if ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true",
   MTLCreateSystemDefaultDevice() == nil {
    print("::warning::No Metal device. Verify the extracted package on a physical Mac before publishing.")
    exit(0)
}
let application = NSApplication.shared
application.setActivationPolicy(.accessory)
let frame = NSRect(x: 0, y: 0, width: 320, height: 240)
let window = NSWindow(contentRect: frame, styleMask: [.titled], backing: .buffered, defer: false)
window.title = "BoxPlayer package playback check"
let host = NSView(frame: frame)
host.wantsLayer = true
window.contentView = host
window.orderFrontRegardless()
let hostID = String(Int(bitPattern: Unmanaged.passUnretained(host).toOpaque()))

DispatchQueue.global(qos: .userInitiated).async {
    guard let library = dlopen(libraryPath, RTLD_NOW | RTLD_LOCAL) else {
        fail("cannot load packaged libmpv")
    }
    let create = symbol(library, "mpv_create", Create.self)
    let initialize = symbol(library, "mpv_initialize", Initialize.self)
    let set = symbol(library, "mpv_set_option_string", SetOption.self)
    let command = symbol(library, "mpv_command", Command.self)
    let get = symbol(library, "mpv_get_property", GetProperty.self)
    guard let mpv = create() else { fail("cannot create player") }
    for (key, value) in [
        ("config", "no"), ("load-scripts", "no"), ("audio", "no"), ("hwdec", "no"),
        ("vo", "gpu-next"), ("wid", hostID), ("force-window", "yes"), ("keep-open", "yes")
    ] {
        guard set(mpv, key, value) >= 0 else { fail("cannot set \(key)") }
    }
    guard initialize(mpv) >= 0 else { fail("cannot initialize player") }
    let loaded = "loadfile".withCString { operation in
        sample.withCString { path in command(mpv, [operation, path, nil]) }
    }
    guard loaded >= 0 else { fail("cannot open Blu-ray sample") }
    let deadline = ProcessInfo.processInfo.systemUptime + 10
    DispatchQueue.main.async {
        Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { _ in
            if ProcessInfo.processInfo.systemUptime >= deadline {
                fail("the sample did not advance in an embedded Metal surface")
            }
            var position: Double = 0
            var duration: Double = 0
            if get(mpv, "time-pos", 5, &position) >= 0, position >= 0.2,
               get(mpv, "duration", 5, &duration) >= 0, (4.0...8.0).contains(duration),
               hasEmbeddedSurface(in: host) {
                print("Packaged libmpv played Blu-ray to \(position)s of \(duration)s inside the host NSView")
                fflush(stdout)
                _exit(0)
            }
        }
    }
}
application.run()
