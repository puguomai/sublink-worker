import { parseServerInfo } from '../../utils.js';

function decode(value) {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

/**
 * Parse an HTTP(S) proxy share link.
 * Format: httpsproxy://[username[:password]@]host:port[#name]
 *         httpproxy://[username[:password]@]host:port[#name]
 *
 * The schemes are deliberately not http/https: those already mean
 * "fetch this subscription URL" in Sublink inputs, so a plain https://
 * proxy URL would be fetched as a subscription instead of becoming a
 * node. httpsproxy means the proxy connection itself is wrapped in TLS
 * (what providers sell as an "HTTPS proxy"); the TLS server name
 * defaults to the proxy host because token-subdomain providers (e.g.
 * URnetwork) authenticate by the host name and present a certificate
 * for it. A ?sni= query parameter overrides the server name for the
 * rare proxy whose certificate names a different host.
 */
export function parseHttpProxy(url) {
    const hashIndex = url.indexOf('#');
    const name = hashIndex === -1 ? '' : decode(url.slice(hashIndex + 1));
    const withoutFragment = hashIndex === -1 ? url : url.slice(0, hashIndex);

    const schemeEnd = withoutFragment.indexOf('://');
    const scheme = schemeEnd === -1 ? '' : withoutFragment.slice(0, schemeEnd).toLowerCase();
    const useTls = scheme === 'httpsproxy';
    let rest = schemeEnd === -1 ? withoutFragment : withoutFragment.slice(schemeEnd + 3);

    let sniOverride = '';
    const queryIndex = rest.indexOf('?');
    if (queryIndex !== -1) {
        const params = new URLSearchParams(rest.slice(queryIndex + 1));
        sniOverride = params.get('sni') || '';
        rest = rest.slice(0, queryIndex);
    }

    const atIndex = rest.lastIndexOf('@');
    let userinfo = '';
    let serverInfo = rest;
    if (atIndex !== -1) {
        userinfo = rest.slice(0, atIndex);
        serverInfo = rest.slice(atIndex + 1);
    }

    const { host, port } = parseServerInfo(serverInfo);
    if (!host || !port) {
        return undefined;
    }

    const result = {
        type: 'http',
        tag: name || 'HTTP',
        server: host,
        server_port: port
    };

    if (userinfo) {
        const colonIndex = userinfo.indexOf(':');
        const username = colonIndex === -1 ? userinfo : userinfo.slice(0, colonIndex);
        const password = colonIndex === -1 ? '' : userinfo.slice(colonIndex + 1);
        if (username) {
            result.username = decode(username);
        }
        if (password) {
            result.password = decode(password);
        }
    }

    if (useTls) {
        result.tls = {
            enabled: true,
            server_name: sniOverride || host
        };
    }

    return result;
}
