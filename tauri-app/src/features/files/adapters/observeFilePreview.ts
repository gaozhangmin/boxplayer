let sharedObserver: ReturnType<typeof createPreviewObserver> | undefined

function createPreviewObserver() {
  const callbacks = new Map<Element, () => void>()
  const observer = new IntersectionObserver(entries => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue
      const load = callbacks.get(target)
      if (!load) continue
      remove(target)
      load()
    }
  }, { rootMargin: '200px' })

  function remove(target: Element) {
    if (!callbacks.delete(target)) return
    observer.unobserve(target)
    if (callbacks.size === 0) sharedObserver = undefined
  }

  return {
    observe(target: Element, load: () => void) {
      callbacks.set(target, load)
      observer.observe(target)
      return () => remove(target)
    },
  }
}

export function observeFilePreview(target: Element, load: () => void) {
  sharedObserver ??= createPreviewObserver()
  return sharedObserver.observe(target, load)
}
