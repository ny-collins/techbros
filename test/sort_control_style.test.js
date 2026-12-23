import fs from 'fs';
import path from 'path';

const css = fs.readFileSync(path.join(process.cwd(), 'src/style.css'), 'utf8');

describe('sort control styling', () => {
    test('the base rule sets background-color, so the select chevron is not reset', () => {
        const rule = css.match(/\n\.library-sort \{([^}]*)\}/)[1];
        expect(rule).not.toMatch(/(^|[;\s])background\s*:/);
        expect(rule).toMatch(/background-color\s*:/);
    });

    test('customizable select is opted into only where supported, for this control only', () => {
        const start = css.indexOf('@supports (appearance: base-select)');
        expect(start).toBeGreaterThan(-1);
        expect(css.match(/appearance:\s*base-select;/g)).toHaveLength(1);
        expect(css.slice(start)).toContain('.library-sort::picker(select)');
    });

    test('the open-state arrow is a thin chevron drawn with a mask, not the default triangle', () => {
        const rule = css.match(/\.library-sort::picker-icon \{([^}]*)\}/)[1];
        expect(rule).toMatch(/content:\s*''/);
        expect(rule).toMatch(/mask:\s*var\(--sort-chevron\)/);
        expect(css).toMatch(/--sort-chevron:[^;]*stroke-width='1\.25'/);
    });
});
