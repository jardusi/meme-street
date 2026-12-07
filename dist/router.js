const appPath = /^\/(?:Earn|Borrow|Portfolio|Analytics|Options|Treasury)(?:\/[\w-]+)*\/?$/;

function routeURL(value) {
  const url = new URL(location.href);
  let route = String(value).replace(/^#/, '').replace(/^\/+|\/+$/g, '');
  if (route === 'Markets') route = 'Analytics';
  url.pathname = appPath.test('/' + route) ? '/' + route : '/';
  url.searchParams.delete('view');
  url.hash = '';
  return url;
}

const appRoute = {
  get hash() {
    return '#' + location.pathname.replace(/^\/|\/$/g, '');
  },
  set hash(value) {
    const url = routeURL(value);
    if (url.href === location.href) return;
    history.pushState(null, '', url);
    window.dispatchEvent(new Event('app-route'));
  }
};

function linkRoute(link) {
  if (!link || link.tagName !== 'A') return '';
  const url = new URL(link.href);
  return url.hash || '#' + (url.searchParams.get('view') ?? url.pathname.replace(/^\/|\/$/g, ''));
}

function migrateBookmark() {
  const oldView = new URLSearchParams(location.search).get('view');
  if (location.hash || oldView !== null)
    history.replaceState(null, '', routeURL(location.hash || oldView));
}
migrateBookmark();
window.addEventListener('popstate', () => {
  migrateBookmark();
  window.dispatchEvent(new Event('app-route'));
});

document.addEventListener('click', event => {
  const link = event.target.closest('a[href]');
  if (!link || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || link.target || link.hasAttribute('download')) return;
  if (link.origin !== location.origin || !(link.pathname === '/' || appPath.test(link.pathname))) return;
  event.preventDefault();
  appRoute.hash = linkRoute(link);
});

function updateLinks(root) {
  const links = root.matches?.('a[href^="#"]') ? [root] : root.querySelectorAll?.('a[href^="#"]') || [];
  for (const link of links) {
    const url = routeURL(link.getAttribute('href'));
    link.setAttribute('href', url.pathname + url.search);
  }
}
new MutationObserver(records => {
  for (const record of records) for (const node of record.addedNodes) updateLinks(node);
}).observe(document.documentElement, {childList:true, subtree:true});
