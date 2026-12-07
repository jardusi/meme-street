const appRoute = {
  get hash() {
    const route = new URLSearchParams(location.search).get('view') || '';
    return /^[\w/-]*$/.test(route) ? '#' + route : '#';
  },
  set hash(value) {
    const url = routeURL(value);
    if (url.href === location.href) return;
    history.pushState(null, '', url);
    window.dispatchEvent(new Event('app-route'));
  }
};
function routeURL(value) {
  const url = new URL(location.href);
  const route = String(value).replace(/^#/, '');
  url.hash = '';
  if (route && /^[\w/-]+$/.test(route)) url.searchParams.set('view', route);
  else url.searchParams.delete('view');
  return url;
}
function linkRoute(link) {
  if (!link || link.tagName !== 'A') return '';
  return link.hash || '#' + (new URL(link.href).searchParams.get('view') || '');
}
function migrateBookmark() {
  if (location.hash) history.replaceState(null, '', routeURL(location.hash));
}
migrateBookmark();
window.addEventListener('popstate', () => {
  migrateBookmark();
  window.dispatchEvent(new Event('app-route'));
});
document.addEventListener('click', event => {
  const link = event.target.closest('a[href]');
  if (!link || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || link.target) return;
  if (link.origin !== location.origin || link.pathname !== location.pathname) return;
  if (!new URL(link.href).searchParams.has('view') && link.getAttribute('href') !== location.pathname) return;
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
