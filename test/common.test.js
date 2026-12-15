import { common } from '../src/ui/common.js';
import { store } from '../src/store.js';

describe('Common UI dialogs and notifications', () => {
    let originalResources;

    beforeEach(() => {
        originalResources = store.state.resources;
        document.body.innerHTML = `
            <button id="dialog-trigger">Open</button>
            <div id="confirmation-overlay" class="confirmation-overlay hidden">
                <div class="confirmation-dialog" role="alertdialog">
                    <h3 id="confirmation-title"></h3>
                    <p id="confirmation-message"></p>
                    <button id="btn-confirm-cancel">Cancel</button>
                    <button id="btn-confirm-ok">Confirm</button>
                </div>
            </div>
            <div id="toast-container"></div>
        `;
        common.elements.confirmOverlay = document.getElementById('confirmation-overlay');
        common.elements.confirmTitle = document.getElementById('confirmation-title');
        common.elements.confirmMessage = document.getElementById('confirmation-message');
        common.elements.confirmBtn = document.getElementById('btn-confirm-ok');
        common.elements.cancelBtn = document.getElementById('btn-confirm-cancel');
        common.elements.toastContainer = document.getElementById('toast-container');
    });

    afterEach(() => {
        store.state.resources = originalResources;
        document.body.innerHTML = '';
        jest.restoreAllMocks();
    });

    test('confirmation dialog closes on Escape and restores focus', async () => {
        const trigger = document.getElementById('dialog-trigger');
        trigger.focus();
        const result = common.confirmAction('Delete these files?', 'Confirm deletion');

        expect(document.activeElement).toBe(common.elements.cancelBtn);
        expect(common.elements.confirmTitle.textContent).toBe('Confirm deletion');

        common.elements.cancelBtn.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true
        }));

        expect(await result).toBe(false);
        expect(common.elements.confirmOverlay.classList.contains('hidden')).toBe(true);
        expect(document.activeElement).toBe(trigger);
    });

    test('announces errors as alerts and other toasts as status messages', () => {
        const errorToast = common.showToast('Could not save', 'error', 0);
        const successToast = common.showToast('Saved', 'success', 0);

        expect(errorToast.getAttribute('role')).toBe('alert');
        expect(errorToast.getAttribute('aria-live')).toBe('assertive');
        expect(successToast.getAttribute('role')).toBe('status');
        expect(successToast.getAttribute('aria-live')).toBe('polite');
    });

    test('exports catalog titles and dates from resource metadata', async () => {
        store.state.resources = [{
            id: 'notes.pdf',
            title: 'Notes.pdf',
            type: 'pdf',
            size: 1024,
            added: '2026-12-01'
        }];
        let exportBlob;
        jest.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
            exportBlob = blob;
            return 'blob:catalog';
        });
        jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

        await common.exportCatalog();

        const catalog = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(JSON.parse(reader.result));
            reader.onerror = reject;
            reader.readAsText(exportBlob);
        });
        expect(catalog.resources[0]).toEqual({
            name: 'Notes.pdf',
            type: 'pdf',
            size: 1024,
            addedAt: '2026-12-01'
        });
    });
});
