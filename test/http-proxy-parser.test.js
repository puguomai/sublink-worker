import { describe, it, expect } from 'vitest';
import { parseHttpProxy } from '../src/parsers/protocols/httpProxyParser.js';
import { ProxyParser } from '../src/parsers/ProxyParser.js';
import { ClashConfigBuilder } from '../src/builders/ClashConfigBuilder.js';
import { SingboxConfigBuilder } from '../src/builders/SingboxConfigBuilder.js';
import { convertYamlProxyToObject } from '../src/parsers/convertYamlProxyToObject.js';
import { createApp } from '../src/app/createApp.jsx';
import { MemoryKVAdapter } from '../src/adapters/kv/memoryKv.js';

const createTestApp = () => createApp({
    kv: new MemoryKVAdapter(),
    assetFetcher: null,
    logger: console,
    config: { configTtlSeconds: 60, shortLinkTtlSeconds: null }
});

// Same shape as a token-subdomain HTTPS proxy URL, dummy token.
const HTTPS_LINK = 'httpsproxy://AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.fireside.example.com:7137#URnetwork-US-Test';

/**
 * Providers that moved SOCKS behind a paid tier still issue HTTPS
 * proxies on free plans, but Sublink had no way to carry one: plain
 * https:// lines mean "fetch this subscription", so HTTPS proxy nodes
 * could not enter a subscription at all. These tests pin the full
 * path — parse, Clash output, sing-box output — for the link shapes
 * HTTPS proxy providers actually emit.
 */
describe('parseHttpProxy', () => {
    it('parses a token-subdomain HTTPS proxy with TLS on the proxy host', () => {
        expect(parseHttpProxy(HTTPS_LINK)).toEqual({
            type: 'http',
            tag: 'URnetwork-US-Test',
            server: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.fireside.example.com',
            server_port: 7137,
            tls: {
                enabled: true,
                server_name: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.fireside.example.com'
            }
        });
    });

    it('parses username, password, host, port and name without TLS', () => {
        expect(parseHttpProxy('httpproxy://alice:s3cret@example.com:8080#My-Http')).toEqual({
            type: 'http',
            tag: 'My-Http',
            server: 'example.com',
            server_port: 8080,
            username: 'alice',
            password: 's3cret'
        });
    });

    it('honours an explicit sni override', () => {
        const parsed = parseHttpProxy('httpsproxy://example.com:443?sni=cdn.example.com#n');
        expect(parsed.tls.server_name).toBe('cdn.example.com');
        expect(parsed.server).toBe('example.com');
    });

    it('omits an empty password instead of emitting a blank one', () => {
        const parsed = parseHttpProxy('httpproxy://alice:@example.com:8080#n');
        expect(parsed.username).toBe('alice');
        expect(parsed.password).toBeUndefined();
    });

    it('returns undefined without a usable host or port', () => {
        expect(parseHttpProxy('httpsproxy://example.com')).toBeUndefined();
        expect(parseHttpProxy('httpsproxy://:443')).toBeUndefined();
    });
});

describe('ProxyParser http proxy dispatch', () => {
    it('parses httpsproxy:// and httpproxy:// links', async () => {
        const viaHttps = await ProxyParser.parse(HTTPS_LINK, 'test');
        expect(viaHttps?.type).toBe('http');
        expect(viaHttps?.tls?.enabled).toBe(true);
        const viaHttp = await ProxyParser.parse('httpproxy://example.com:8080#n', 'test');
        expect(viaHttp?.type).toBe('http');
        expect(viaHttp?.tls).toBeUndefined();
    });
});

describe('http proxy node in builder outputs', () => {
    const node = {
        type: 'http',
        tag: 'URnetwork-US-Test',
        server: 'TOKEN.fireside.example.com',
        server_port: 7137,
        tls: { enabled: true, server_name: 'TOKEN.fireside.example.com' }
    };

    it('Clash emits an http proxy with tls and sni', () => {
        const converted = ClashConfigBuilder.prototype.convertProxy(node);
        expect(converted).toEqual({
            name: 'URnetwork-US-Test',
            type: 'http',
            server: 'TOKEN.fireside.example.com',
            port: 7137,
            tls: true,
            sni: 'TOKEN.fireside.example.com'
        });
    });

    it('Clash omits tls for a plain HTTP proxy', () => {
        const converted = ClashConfigBuilder.prototype.convertProxy({
            type: 'http',
            tag: 'Plain',
            server: 'example.com',
            server_port: 8080,
            username: 'alice',
            password: 's3cret'
        });
        expect(converted).toEqual({
            name: 'Plain',
            type: 'http',
            server: 'example.com',
            port: 8080,
            username: 'alice',
            password: 's3cret'
        });
    });

    it('sing-box passes the http outbound through with its tls object', () => {
        const converted = SingboxConfigBuilder.prototype.convertProxy(node);
        expect(converted.type).toBe('http');
        expect(converted.tag).toBe('URnetwork-US-Test');
        expect(converted.server).toBe('TOKEN.fireside.example.com');
        expect(converted.server_port).toBe(7137);
        expect(converted.tls).toEqual({ enabled: true, server_name: 'TOKEN.fireside.example.com' });
    });

    it('Clash YAML input converts an http proxy with tls', () => {
        const converted = convertYamlProxyToObject({
            name: 'Yaml-Https',
            type: 'http',
            server: 'TOKEN.fireside.example.com',
            port: 7137,
            tls: true,
            sni: 'TOKEN.fireside.example.com'
        });
        expect(converted).toEqual({
            tag: 'Yaml-Https',
            type: 'http',
            server: 'TOKEN.fireside.example.com',
            server_port: 7137,
            tls: { enabled: true, server_name: 'TOKEN.fireside.example.com' }
        });
    });
});

describe('http proxy node in live endpoints', () => {
    it('GET /singbox includes the http outbound', async () => {
        const app = createTestApp();
        const res = await app.request(`http://localhost/singbox?config=${encodeURIComponent(HTTPS_LINK)}`);
        expect(res.status).toBe(200);
        const json = await res.json();
        const outbound = json.outbounds.find(o => o?.tag === 'URnetwork-US-Test');
        expect(outbound).toMatchObject({
            type: 'http',
            server: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.fireside.example.com',
            server_port: 7137,
            tls: { enabled: true }
        });
    });

    it('GET /clash includes the http proxy with tls', async () => {
        const app = createTestApp();
        const res = await app.request(`http://localhost/clash?config=${encodeURIComponent(HTTPS_LINK)}`);
        expect(res.status).toBe(200);
        const text = await res.text();
        expect(text).toContain('URnetwork-US-Test');
        expect(text).toContain('type: http');
        expect(text).toContain('tls: true');
    });
});
