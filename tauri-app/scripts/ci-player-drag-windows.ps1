param(
    [Parameter(Mandatory)][int] $X,
    [Parameter(Mandatory)][int] $Y
)

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Threading;

public static class PlayerDrag {
    [StructLayout(LayoutKind.Sequential)]
    private struct Point {
        public int X;
        public int Y;
    }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindow(string windowClass, string title);
    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool ClientToScreen(IntPtr window, ref Point point);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")]
    private static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);

    private static void Move(int x, int y) {
        if (!SetCursorPos(x, y)) throw new Win32Exception();
    }

    public static void Run(int x, int y) {
        IntPtr window = FindWindow(null, "BoxPlayer \u00b7 Player");
        if (window == IntPtr.Zero) throw new InvalidOperationException("Missing native player window");
        SetForegroundWindow(window);
        Point start = new Point { X = x, Y = y };
        if (!ClientToScreen(window, ref start)) throw new Win32Exception();
        Move(start.X, start.Y);
        Thread.Sleep(180);
        mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
        try {
            Thread.Sleep(160);
            for (int step = 1; step <= 12; step++) {
                Move(start.X + step * 7, start.Y + step * 5);
                Thread.Sleep(25);
            }
        } finally {
            mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
        }
    }
}
'@
[PlayerDrag]::Run($X, $Y)
