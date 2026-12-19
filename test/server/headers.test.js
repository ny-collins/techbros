import fs from 'fs';
import path from 'path';

const text = fs.readFileSync(path.join(process.cwd(), 'public', '_headers'), 'utf8');

function header(name) {
    const line = text.split('\n').map(l => l.trim()).find(l => l.toLowerCase().startsWith(name.toLowerCase() + ':'));
    return line ? line.slice(name.length + 1).trim() : null;
}

function directive(csp, name) {
    const part = csp.split(';').map(p => p.trim()).find(p => p.startsWith(name + ' ') || p === name);
    return part ? part.split(/\s+/).slice(1) : null;
}

describe('response headers', () => {
    const csp = header('Content-Security-Policy');

    test('a Content-Security-Policy is present', () => {
        expect(csp).toBeTruthy();
    });

    test('scripts may only come from this origin, with no inline code or eval', () => {
        const scripts = directive(csp, 'script-src');
        expect(scripts).toContain("'self'");
        expect(scripts).not.toContain("'unsafe-inline'");
        expect(scripts).not.toContain("'unsafe-eval'");
    });

    test('network connections are limited to this origin and the PeerJS signalling server', () => {
        const connect = directive(csp, 'connect-src');
        expect(connect).toEqual(["'self'", 'https://*.peerjs.com', 'wss://*.peerjs.com']);
    });

    test('no third-party font hosts are allowed because fonts are self-hosted', () => {
        expect(csp).not.toMatch(/googleapis|gstatic/);
        expect(directive(csp, 'font-src')).toEqual(["'self'"]);
    });

    test('framing, plugins and base URL changes stay blocked', () => {
        expect(directive(csp, 'frame-ancestors')).toEqual(["'none'"]);
        expect(directive(csp, 'object-src')).toEqual(["'none'"]);
        expect(directive(csp, 'base-uri')).toEqual(["'self'"]);
    });

    test('the obsolete XSS auditor is switched off', () => {
        expect(header('X-XSS-Protection')).toBe('0');
    });
});
