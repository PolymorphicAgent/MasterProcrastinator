// Address helpers for the --dev guards.

/** True for an address that only the local machine can reach: localhost, 127.0.0.0/8, ::1 (and ::ffff:127.x.x.x). */
export function isLoopbackHost(host) {
  if (typeof host !== 'string') return false;
  let h = host.trim().toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h === 'localhost' || h === '::1') return true;
  if (h.startsWith('::ffff:')) h = h.slice(7);
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const octets = m.slice(1).map(Number);
  return octets.every((o) => o <= 255) && octets[0] === 127;
}

/**
 * Is this request's Host header one of the three loopback names with the server's own port?
 * A DNS-rebinding page reaches the server with its own domain name in Host, so it fails here.
 * `rawHeaders` is req.rawHeaders: a request with more than one Host header is refused.
 */
export function hostHeaderAllowed(rawHeaders, port) {
  const hosts = [];
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) {
    if (rawHeaders[i].toLowerCase() === 'host') hosts.push(rawHeaders[i + 1]);
  }
  if (hosts.length !== 1) return false;
  const h = hosts[0].trim().toLowerCase();
  return h === `localhost:${port}` || h === `127.0.0.1:${port}` || h === `[::1]:${port}`;
}
