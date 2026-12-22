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
});
