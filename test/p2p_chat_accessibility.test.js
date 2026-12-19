jest.mock('peerjs', () => ({ Peer: jest.fn() }));
jest.mock('qrcode', () => ({ __esModule: true, default: { toCanvas: jest.fn() } }));

import { p2pUI } from '../src/ui/p2p_ui.js';

describe('chat bubbles', () => {
    beforeEach(() => {
        document.body.innerHTML = '<div id="transfer-feed" role="log" aria-live="polite"></div>';
        p2pUI.elements.transferFeed = document.getElementById('transfer-feed');
    });

    test('do not create their own live regions inside the feed', () => {
        p2pUI._renderChatBubble({ text: 'hello', isOutgoing: false, timestamp: Date.now() });
        const bubble = document.querySelector('.chat-bubble');
        expect(bubble.hasAttribute('role')).toBe(false);
        expect(bubble.hasAttribute('aria-live')).toBe(false);
    });

    test('say who sent the message to assistive technology', () => {
        p2pUI._renderChatBubble({ text: 'hello', isOutgoing: true, timestamp: Date.now() });
        p2pUI._renderChatBubble({ text: 'hi', isOutgoing: false, timestamp: Date.now() });
        const labels = [...document.querySelectorAll('.chat-bubble > .visually-hidden')].map(el => el.textContent);
        expect(labels).toEqual(['You sent:', 'Message received:']);
    });

    test('still escape message text', () => {
        p2pUI._renderChatBubble({ text: '<img src=x onerror=alert(1)>', isOutgoing: false, timestamp: Date.now() });
        expect(document.querySelector('.chat-bubble img')).toBeNull();
        expect(document.querySelector('.bubble-text').textContent).toBe('<img src=x onerror=alert(1)>');
    });
});
