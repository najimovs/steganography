type MountPage = (root: HTMLElement) => void

const pages = {
  home: {
    title: 'Overview',
    load: async () => (await import('./home-page')).mountHomePage,
  },
  pdf: {
    title: 'Document workspace',
    load: async () => (await import('./pdf-page')).mountPdfPage,
  },
  image: {
    title: 'Image workspace',
    load: async () => (await import('./image-page')).mountImagePage,
  },
  payload: {
    title: 'Keyed payload workspace',
    load: async () => (await import('./payload-page')).mountPayloadPage,
  },
} satisfies Record<string, { title: string, load: () => Promise<MountPage> }>
type Workspace = keyof typeof pages

function currentWorkspace(): Workspace {
  for (const name of Object.keys(pages) as Workspace[]) {
    if (location.hash === '#/' + name) return name
  }
  if (location.hash && location.hash !== '#/') history.replaceState(history.state, '', '#/')
  return 'home'
}

export function startRouter(onNavigate: (page: Workspace) => void) {
  const mounted = new Set<Workspace>()
  const links = document.querySelectorAll<HTMLAnchorElement>('.workspace-nav [data-route]')
  const status = document.getElementById('route-status')!
  let revision = 0

  async function navigate() {
    const initial = revision === 0
    const visit = ++revision
    const name = currentWorkspace()
    const page = pages[name]
    const root = document.getElementById(name + '-page')!
    onNavigate(name)
    document.title = 'steganolab · ' + page.title
    for (const link of links) {
      const active = link.dataset.route === name
      if (active) link.setAttribute('aria-current', 'page')
      else link.removeAttribute('aria-current')
      document.getElementById(link.dataset.route + '-page')!.hidden = !active
    }
    const previousFocus = document.activeElement

    if (!mounted.has(name)) {
      status.textContent = 'Opening ' + page.title.toLowerCase() + '…'
      status.hidden = false
      try {
        const mount = await page.load()
        if (visit !== revision) return
        mount(root)
        mounted.add(name)
      } catch {
        if (visit === revision) status.textContent = 'Unable to open this workspace. Reload the page to try again.'
        return
      }
    }
    status.hidden = true
    if (!initial && document.activeElement === previousFocus) {
      root.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true })
      window.scrollTo(0, 0)
    }
  }

  window.addEventListener('hashchange', navigate)
  void navigate()
}
