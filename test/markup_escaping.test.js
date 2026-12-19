import { common } from '../src/ui/common.js';

describe('text placed in innerHTML templates is escaped', () => {
    const payload = '<img src=x onerror="alert(1)">';

    beforeEach(() => {
        document.body.innerHTML = '<div id="toast-container"></div>';
        common.elements.toastContainer = document.getElementById('toast-container');
    });

    test('loading messages render as text', () => {
        const loader = common.createLoadingElement(payload);
        expect(loader.querySelector('img')).toBeNull();
        expect(loader.querySelector('.loading-message').textContent).toBe(payload);
    });

    test('retryable error messages render as text', () => {
        common.showRetryableError(payload, () => {});
        const toast = document.querySelector('.toast-retry');
        expect(toast.querySelector('img')).toBeNull();
        expect(toast.querySelector('.toast-message').textContent).toBe(payload);
    });
});
