import { common } from './common.js';
import { store } from '../store.js';
import { security } from '../utils/security.js';

export const viewer = {
    elements: {
        container: document.getElementById('player-container'),
        backButton: document.getElementById('btn-back-library'),
        infoPanel: null,
    },

    currentResource: null,
    currentRouter: null,
    imageGallery: [],
    currentImageIndex: -1,

    init(router) {
        if (this.elements.backButton) {
            this.elements.backButton.addEventListener('click', () => {
                this.leave();
                this._goBack(router);
            });
        }

        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && this.currentResource && !event.defaultPrevented) {
                const field = event.target?.closest?.('input, textarea, select, [contenteditable="true"]');
                if (field) {
                    // Escape in a field leaves the field, not the file.
                    field.blur();
                } else if (!event.target?.closest?.('[role="dialog"], [role="alertdialog"]') && !document.querySelector('.sidebar.open')) {
                    this.leave();
                    this._goBack(router);
                }
            }

            if (
                this.currentResource?.type === 'image' &&
                (event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
                !event.target?.closest?.('input, textarea, select, [contenteditable="true"]')
            ) {
                event.preventDefault();
                this._navigateImage(event.key === 'ArrowLeft' ? -1 : 1);
            }
        });
    },

    // The one way out of the viewer: stops media, empties the page, leaves
    // fullscreen and brings the snow back. Called by Back, Escape and by the
    // router whenever any other view is shown (sidebar link, browser Back).
    leave() {
        if (document.fullscreenElement && document.fullscreenElement === this.elements.container) {
            document.exitFullscreen?.()?.catch?.(() => {});
        }
        this.clear();
        if (window.snowSystem) window.snowSystem.resume();
    },

    onViewChange(viewId, router) {
        if (viewId === 'resource') {
            // Reached by Forward, a bookmark or a reload: there is no file to show.
            if (!this.currentResource) {
                const id = history.state?.fileId;
                const file = id ? (store.getResources().find(item => item.id === id) || store.state.pinnedMeta?.[id]) : null;
                if (file) {
                    this.open(file, router);
                    return;
                }
                router.navigateTo('library', false);
                history.replaceState({ view: 'library' }, '', '/');
            }
            return;
        }
        if (this.currentResource) this.leave();
    },

    clear() {
        // Stop media and release the PDF viewer while they are still on the page:
        // once the container is emptied there is nothing left for this to find.
        this._cleanupCurrentViewer();
        if (this.elements.container) {
            this.elements.container.innerHTML = '';
        }
        if (this.elements.infoPanel) {
            this.elements.infoPanel.remove();
            this.elements.infoPanel = null;
        }

        this.currentResource = null;
        this.imageGallery = [];
        this.currentImageIndex = -1;
    },

    _cleanupCurrentViewer() {
        if (this.currentPDFViewer) {
            this.currentPDFViewer.cleanup && this.currentPDFViewer.cleanup();
            this.currentPDFViewer = null;
        }

        const mediaElements = this.elements.container?.querySelectorAll('audio, video');
        if (mediaElements) {
            mediaElements.forEach(el => {
                el.pause();
                el.src = '';
                el.load();
            });
        }
    },

    open(resource, router, imageGallery) {
        const gallery = resource.type === 'image'
            ? [...(imageGallery || store.getResources()).filter(item => item.type === 'image')]
            : [];
        let imageIndex = gallery.findIndex(item => item.id === resource.id);
        if (resource.type === 'image' && imageIndex === -1) {
            gallery.push(resource);
            imageIndex = gallery.length - 1;
        }

        common.closeSidebar();
        this.clear();
        this.currentResource = resource;
        this.currentRouter = router;
        this.imageGallery = gallery;
        this.currentImageIndex = imageIndex;
        store.markRecent(resource);

        if (window.snowSystem) window.snowSystem.pause();

        const container = this.elements.container;
        if (!container) return;

        this._createFileInfoPanel(resource);

        container.style.overflow = '';
        container.style.display = '';
        container.style.alignItems = '';
        container.style.justifyContent = '';

        this._showLoadingState(resource);

        if (resource.type === 'audio') {
            this._renderAudio(resource, container);
        } else if (resource.type === 'video') {
            this._renderVideo(resource, container);
        } else if (resource.type === 'pdf') {
            // The PDF viewer is created below, once the view is visible.
        } else if (resource.type === 'image') {
            this._renderImage(resource, container);
        } else if (resource.type === 'text') {
            this._renderText(resource, container);
        } else {
            this._renderGeneric(resource, container);
        }

        const navigation = router.navigateTo('resource');
        Promise.resolve(navigation).then(() => {
            if (this.currentResource === resource && router.currentView === 'resource') {
                try {
                    history.replaceState({ view: 'resource', fileId: resource.id }, '', `#file/${encodeURIComponent(resource.id)}`);
                } catch { /* the address stays as it is */ }
            }
        }).catch(() => {});
        if (resource.type !== 'pdf') {
            Promise.resolve(navigation).then(() => {
                if (this.currentResource === resource) {
                    this.elements.infoPanel?.querySelector('.file-info-name')?.focus({ preventScroll: true });
                }
            }).catch(() => {});
        }
        if (resource.type === 'pdf') {
            navigation.then(() => {
                if (this.currentResource === resource && router.currentView === 'resource') {
                    this._renderPDF(resource, container);
                }
            }).catch(error => {
                console.error('[Viewer] Failed to open PDF:', error);
                common.showToast('Could not open PDF viewer', 'error');
            });
        }
    },

    _navigateImage(direction) {
        const nextIndex = this.currentImageIndex + direction;
        if (nextIndex < 0 || nextIndex >= this.imageGallery.length) return;
        this.open(this.imageGallery[nextIndex], this.currentRouter, this.imageGallery);
    },

    _createFileInfoPanel(resource) {
        if (this.elements.infoPanel) {
            this.elements.infoPanel.remove();
        }

        const panel = document.createElement('div');
        panel.className = 'file-info-toolbar';

        const addedDate = new Date(resource.added || resource.date || NaN);
        const details = [
            resource.type.toUpperCase(),
            resource.size ? common.formatBytes(resource.size) : '',
            isNaN(addedDate.getTime()) ? '' : addedDate.toLocaleDateString()
        ].filter(Boolean).join(' \u00b7 ');

        panel.innerHTML = `
            <div class="file-info-title">
                <h2 class="file-info-name" tabindex="-1">${common.sanitizeText(resource.title)}</h2>
                <span>${details}</span>
            </div>
            <div class="info-actions">
                <button class="btn-action" id="btn-pin-resource" type="button">
                    <i class="ph ph-push-pin" aria-hidden="true"></i><span>Pin</span>
                </button>
                <button class="btn-action" id="btn-download-resource" type="button" title="Download" aria-label="Download file">
                    <i class="ph ph-download-simple" aria-hidden="true"></i><span>Download</span>
                </button>
                <button class="btn-action" id="btn-share-resource" type="button" title="Share link" aria-label="Share link">
                    <i class="ph ph-link" aria-hidden="true"></i><span>Share link</span>
                </button>
                ${store.canAirshare(resource) ? `
                <button class="btn-action" id="btn-airshare-resource" type="button" title="Send via Airshare" aria-label="Send via Airshare">
                    <i class="ph ph-share-network" aria-hidden="true"></i><span>Airshare</span>
                </button>` : ''}
            </div>
        `;

        const downloadLink = panel.querySelector('#btn-download-resource');
        downloadLink.addEventListener('click', async () => {
            downloadLink.disabled = true;
            try {
                await store.downloadResource(resource, (percent) => {
                    downloadLink.querySelector('span').textContent = `${percent}%`;
                });
                common.showToast('Download started', 'success');
            } catch (error) {
                common.showToast(error.message || 'Download failed', 'error');
            } finally {
                downloadLink.disabled = false;
                downloadLink.querySelector('span').textContent = 'Download';
            }
        });

        const pinButton = panel.querySelector('#btn-pin-resource');
        const showPinState = (isPinned) => {
            const label = isPinned ? 'Remove offline copy' : 'Pin file for offline use';
            pinButton.classList.toggle('active', isPinned);
            pinButton.querySelector('span').textContent = isPinned ? 'Pinned' : 'Pin';
            pinButton.title = label;
            pinButton.setAttribute('aria-label', label);
        };
        showPinState(store.isPinned(resource.id));
        pinButton.addEventListener('click', async () => {
            pinButton.disabled = true;
            try {
                const newState = await store.togglePin(resource.id, (percent) => {
                    pinButton.querySelector('span').textContent = `${percent}%`;
                });
                showPinState(newState);
                common.showToast(newState ? 'File pinned for offline use' : 'Offline copy removed', 'success');
            } catch (error) {
                showPinState(store.isPinned(resource.id));
                common.showToast(error.message || 'Could not update offline copy', 'error');
            } finally {
                pinButton.disabled = false;
            }
        });

        const header = document.querySelector('.player-header');
        if (header) header.appendChild(panel);
        this.elements.infoPanel = panel;

        panel.querySelector('#btn-share-resource').addEventListener('click', async () => {
            const absoluteUrl = new URL(resource.url, location.href).href;
            if (navigator.share) {
                navigator.share({ title: resource.title, url: absoluteUrl }).catch(() => {});
                return;
            }
            try {
                await navigator.clipboard.writeText(absoluteUrl);
                common.showToast('Link copied to clipboard', 'success');
            } catch (error) {
                common.showToast('Could not copy the link', 'error');
            }
        });

        const airshareButton = panel.querySelector('#btn-airshare-resource');
        if (airshareButton) {
            airshareButton.addEventListener('click', async () => {
                const label = airshareButton.querySelector('span');
                airshareButton.disabled = true;
                try {
                    const file = await store.fetchResourceFile(resource, (percent) => {
                        label.textContent = `${percent}%`;
                    });
                    window.dispatchEvent(new CustomEvent('airshare:send', { detail: { files: [file] } }));
                } catch (error) {
                    common.showToast(error.message || 'Could not read this file. Check your connection and try again.', 'error');
                } finally {
                    airshareButton.disabled = false;
                    label.textContent = 'Airshare';
                }
            });
        }
    },

    // Back goes to the history entry the file was opened from (a category list,
    // say) instead of always landing on the library home.
    _goBack(router) {
        if (history.state?.view === 'resource') {
            history.back();
            return;
        }
        router.navigateTo('library');
    },

    _showLoadingState(resource) {
        const container = this.elements.container;
        const loader = document.createElement('div');
        loader.className = 'viewer-loading';
        loader.innerHTML = `
            <div class="spinner"></div>
            <p>Loading ${resource.type}...</p>
        `;
        container.appendChild(loader);

        setTimeout(() => loader.remove(), 5000);
    },

    async _renderText(resource, container) {
        container.innerHTML = '<div class="loading-bar"><div class="loading-progress"></div></div>';

        try {
            const response = await fetch(resource.url);
            if (!response.ok) throw new Error('Failed to load text');
            const text = await response.text();
            if (this.currentResource !== resource) return;

            const pre = document.createElement('pre');
            pre.style.padding = '2rem';
            pre.style.whiteSpace = 'pre-wrap';
            pre.style.fontFamily = 'monospace';
            pre.style.color = 'var(--text-main)';
            pre.style.overflow = 'auto';
            pre.style.height = '100%';
            pre.textContent = text;

            container.innerHTML = '';
            container.appendChild(pre);
        } catch (e) {
            if (this.currentResource !== resource) return;
            common.showToast('Could not load text file', 'error');
            container.replaceChildren();
            this._renderGeneric(resource, container);
        }
    },

    _renderGeneric(resource, container) {
        container.querySelector('.viewer-loading')?.remove();
        const wrapper = document.createElement('div');
        wrapper.style.display = 'flex';
        wrapper.style.flexDirection = 'column';
        wrapper.style.alignItems = 'center';
        wrapper.style.justifyContent = 'center';
        wrapper.style.height = '100%';
        wrapper.style.gap = '2rem';

        const icon = document.createElement('i');
        icon.className = 'ph ph-file';
        if (resource.type === 'archive') icon.className = 'ph ph-file-archive';
        if (resource.type === 'word') icon.className = 'ph ph-file-doc';
        if (resource.type === 'presentation') icon.className = 'ph ph-file-ppt';
        if (resource.type === 'spreadsheet') icon.className = 'ph ph-file-xls';
        icon.setAttribute('aria-hidden', 'true');
        icon.style.fontSize = '8rem';
        icon.style.color = 'var(--primary)';

        const msg = document.createElement('p');
        msg.textContent = 'No preview is available for this file type. Download it to open it in another app.';
        msg.style.color = 'var(--text-muted)';

        const btn = document.createElement('a');
        btn.href = resource.url;
        btn.download = resource.id || resource.title;
        btn.className = 'btn primary';
        btn.innerHTML = '<i class="ph ph-download-simple" aria-hidden="true"></i> Download file';

        wrapper.appendChild(icon);
        wrapper.appendChild(msg);
        wrapper.appendChild(btn);
        container.appendChild(wrapper);
    },

    // Resumes where the person stopped. Saves at most every 5 seconds while
    // playing, and when playback pauses (which includes leaving the viewer).
    _rememberPosition(media, resource) {
        const key = `techbros_position_${resource.id}`;
        let lastSave = 0;
        const save = () => {
            if (!Number.isFinite(media.currentTime)) return;
            try {
                localStorage.setItem(key, String(media.currentTime));
            } catch (error) {
                // Storage full or blocked: playback still works, it just will not resume.
            }
            lastSave = Date.now();
        };
        media.addEventListener('loadedmetadata', () => {
            let saved = 0;
            try {
                saved = Number(localStorage.getItem(key));
            } catch (error) {
                saved = 0;
            }
            if (saved > 0 && saved < media.duration - 5) media.currentTime = saved;
        });
        media.addEventListener('timeupdate', () => {
            if (!media.paused && Date.now() - lastSave >= 5000) save();
        });
        media.addEventListener('pause', () => {
            if (!media.ended && media.currentTime > 0) save();
        });
    },

    _renderAudio(resource, container) {
        const loader = container.querySelector('.viewer-loading');
        if (loader) loader.remove();

        const card = document.createElement('div');
        card.className = 'audio-player-card';

        const coverContainer = document.createElement('div');
        coverContainer.className = 'audio-cover-container';
        if (resource.cover) {
            const img = document.createElement('img');
            img.src = resource.cover;
            img.className = 'player-cover-art';
            img.alt = '';
            img.addEventListener('error', () => {
                coverContainer.innerHTML = '';
                coverContainer.appendChild(this._createAudioFallback());
            });
            coverContainer.appendChild(img);
        } else {
            coverContainer.appendChild(this._createAudioFallback());
        }

        const metaDiv = document.createElement('div');
        metaDiv.className = 'player-meta';
        const title = document.createElement('h2');
        title.textContent = resource.title;
        metaDiv.appendChild(title);

        if (resource.artist || resource.album) {
            const subtitle = document.createElement('p');
            subtitle.className = 'audio-subtitle';
            subtitle.textContent = [resource.artist, resource.album].filter(Boolean).join(' • ');
            metaDiv.appendChild(subtitle);
        }

        const audio = document.createElement('audio');
        audio.controls = true;
        audio.autoplay = true;
        audio.src = resource.url;
        audio.controlsList = 'nodownload';
        this._rememberPosition(audio, resource);

        const speedControl = document.createElement('div');
        speedControl.className = 'playback-speed-control';
        speedControl.innerHTML = `
            <label for="playback-speed">Speed:</label>
            <select id="playback-speed">
                <option value="0.5">0.5x</option>
                <option value="0.75">0.75x</option>
                <option value="1" selected>1x</option>
                <option value="1.25">1.25x</option>
                <option value="1.5">1.5x</option>
                <option value="2">2x</option>
            </select>
        `;

        speedControl.querySelector('select').addEventListener('change', (e) => {
            audio.playbackRate = parseFloat(e.target.value);
        });

        card.appendChild(coverContainer);
        card.appendChild(metaDiv);
        card.appendChild(audio);
        card.appendChild(speedControl);

        container.appendChild(card);
    },

    _renderVideo(resource, container) {
        const loader = container.querySelector('.viewer-loading');
        if (loader) loader.remove();

        const wrapper = document.createElement('div');
        wrapper.className = 'video-player-wrapper';

        const video = document.createElement('video');
        video.className = 'full-viewer';
        video.controls = true;
        video.autoplay = true;
        video.src = resource.url;
        video.onerror = () => common.showToast('This video cannot be played in your browser. Download it to open it in a media player.', 'error');
        this._rememberPosition(video, resource);

        wrapper.appendChild(video);

        const speedControl = document.createElement('div');
        speedControl.className = 'video-speed-control';
        speedControl.setAttribute('role', 'group');
        speedControl.setAttribute('aria-label', 'Playback speed');
        speedControl.innerHTML = `
            <button class="speed-btn" type="button" data-speed="0.5" aria-pressed="false">0.5x</button>
            <button class="speed-btn active" type="button" data-speed="1" aria-pressed="true">1x</button>
            <button class="speed-btn" type="button" data-speed="1.5" aria-pressed="false">1.5x</button>
            <button class="speed-btn" type="button" data-speed="2" aria-pressed="false">2x</button>
        `;

        speedControl.querySelectorAll('.speed-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                video.playbackRate = parseFloat(btn.dataset.speed);
                speedControl.querySelectorAll('.speed-btn').forEach(b => {
                    b.classList.remove('active');
                    b.setAttribute('aria-pressed', 'false');
                });
                btn.classList.add('active');
                btn.setAttribute('aria-pressed', 'true');
            });
        });

        wrapper.appendChild(speedControl);
        container.appendChild(wrapper);
    },

    async _renderPDF(resource, container) {
        this._cleanupCurrentViewer();

        const pdfContainer = document.createElement('div');
        pdfContainer.className = 'full-viewer pdf-viewer-root';
        container.appendChild(pdfContainer);
        try {
            const { PDFViewer } = await import('../pdf_viewer.js');
            if (this.currentResource !== resource || !pdfContainer.isConnected) return;
            this.currentPDFViewer = new PDFViewer(
                pdfContainer,
                resource.url,
                resource.title || resource.id || 'document.pdf'
            );
            const loading = this.currentPDFViewer.init();
            container.querySelector('.viewer-loading')?.remove();
            await loading;
            if (this.currentResource === resource && this.currentRouter.currentView === 'resource') {
                pdfContainer.focus({ preventScroll: true });
            }
        } catch (error) {
            console.error('[Viewer] Failed to load PDF viewer:', error);
            container.querySelector('.viewer-loading')?.remove();
            const errorState = document.createElement('div');
            errorState.className = 'error-state';
            errorState.innerHTML = '<i class="ph ph-warning-circle" aria-hidden="true"></i><p>Could not load the PDF viewer.</p>';
            const externalUrl = security.sanitizeURL(resource.url);
            if (externalUrl) {
                const link = document.createElement('a');
                link.href = externalUrl;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.className = 'btn secondary';
                link.textContent = 'Open Externally';
                errorState.appendChild(link);
            }
            pdfContainer.replaceChildren(errorState);
            common.showToast('Could not load PDF viewer', 'error');
        }
    },

    _renderImage(resource, container) {
        const loader = container.querySelector('.viewer-loading');
        if (loader) loader.remove();

        const wrapper = document.createElement('div');
        wrapper.className = 'image-viewer-wrapper';

        const img = document.createElement('img');
        img.src = resource.url;
        img.alt = resource.title || 'Image';
        img.draggable = false;
        img.onerror = () => {
            img.style.display = 'none';
            common.showToast('Could not load this image.', 'error');
        };

        let scale = 1;
        let rotation = 0;
        let lastScale = 1;
        let startDist = 0;
        let isPinching = false;
        let posX = 0, posY = 0;
        let lastX = 0, lastY = 0;
        let touchStart = null;
        let pointerPanStart = null;

        const updateTransform = () => {
            img.style.transform = `translate(${posX}px, ${posY}px) scale(${scale}) rotate(${rotation}deg)`;
            zoomLabel.textContent = `${Math.round(scale * 100)}%`;
        };

        img.addEventListener('touchstart', (e) => {
            if (e.touches.length === 2) {
                touchStart = null;
                isPinching = true;
                startDist = Math.hypot(
                    e.touches[0].clientX - e.touches[1].clientX,
                    e.touches[0].clientY - e.touches[1].clientY
                );
                lastScale = scale;
            } else if (e.touches.length === 1) {
                touchStart = {
                    x: e.touches[0].clientX,
                    y: e.touches[0].clientY
                };
                lastX = e.touches[0].clientX - posX;
                lastY = e.touches[0].clientY - posY;
            }
        });

        img.addEventListener('touchmove', (e) => {
            if (isPinching && e.touches.length === 2) {
                const dist = Math.hypot(
                    e.touches[0].clientX - e.touches[1].clientX,
                    e.touches[0].clientY - e.touches[1].clientY
                );
                scale = Math.min(Math.max(0.5, lastScale * (dist / startDist)), 5);
                updateTransform();
                e.preventDefault();
            } else if (!isPinching && e.touches.length === 1 && scale > 1) {
                posX = e.touches[0].clientX - lastX;
                posY = e.touches[0].clientY - lastY;
                updateTransform();
                e.preventDefault();
            }
        }, { passive: false });

        img.addEventListener('touchend', (e) => {
            const wasPinching = isPinching;
            isPinching = false;
            const touch = e.changedTouches[0];
            if (!wasPinching && touchStart && touch && scale <= 1) {
                const deltaX = touch.clientX - touchStart.x;
                const deltaY = touch.clientY - touchStart.y;
                if (Math.abs(deltaX) >= 50 && Math.abs(deltaX) > Math.abs(deltaY) * 1.25) {
                    this._navigateImage(deltaX < 0 ? 1 : -1);
                }
            }
            touchStart = null;
        });

        img.addEventListener('touchcancel', () => {
            isPinching = false;
            touchStart = null;
        });

        img.addEventListener('pointerdown', (event) => {
            if (event.pointerType === 'touch' || event.button !== 0 || scale <= 1) return;
            pointerPanStart = {
                id: event.pointerId,
                x: event.clientX,
                y: event.clientY,
                posX,
                posY
            };
            img.setPointerCapture?.(event.pointerId);
            event.preventDefault();
        });

        img.addEventListener('pointermove', (event) => {
            if (!pointerPanStart || event.pointerId !== pointerPanStart.id) return;
            posX = pointerPanStart.posX + event.clientX - pointerPanStart.x;
            posY = pointerPanStart.posY + event.clientY - pointerPanStart.y;
            updateTransform();
        });

        const endPointerPan = (event) => {
            if (!pointerPanStart || (event && event.pointerId !== pointerPanStart.id)) return;
            img.releasePointerCapture?.(pointerPanStart.id);
            pointerPanStart = null;
        };
        img.addEventListener('pointerup', endPointerPan);
        img.addEventListener('pointercancel', endPointerPan);

        const controls = document.createElement('div');
        controls.className = 'image-controls';
        controls.innerHTML = `
            ${this.imageGallery.length > 1 ? `
                <button class="btn-icon image-gallery-prev" type="button" aria-label="Previous photo" title="Previous photo" ${this.currentImageIndex === 0 ? 'disabled' : ''}>
                    <i class="ph ph-caret-left" aria-hidden="true"></i>
                </button>
                <span class="image-gallery-count" aria-live="polite">${this.currentImageIndex + 1} / ${this.imageGallery.length}</span>
                <button class="btn-icon image-gallery-next" type="button" aria-label="Next photo" title="Next photo" ${this.currentImageIndex === this.imageGallery.length - 1 ? 'disabled' : ''}>
                    <i class="ph ph-caret-right" aria-hidden="true"></i>
                </button>
                <div class="control-divider"></div>
            ` : ''}
            <button class="btn-icon" id="zoom-out" title="Zoom Out" aria-label="Zoom out">
                <i class="ph ph-minus" aria-hidden="true"></i>
            </button>
            <span id="zoom-label">100%</span>
            <button class="btn-icon" id="zoom-in" title="Zoom In" aria-label="Zoom in">
                <i class="ph ph-plus" aria-hidden="true"></i>
            </button>
            <div class="control-divider"></div>
            <button class="btn-icon" id="rotate-left" title="Rotate Left" aria-label="Rotate left">
                <i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i>
            </button>
            <button class="btn-icon" id="rotate-right" title="Rotate Right" aria-label="Rotate right">
                <i class="ph ph-arrow-clockwise" aria-hidden="true"></i>
            </button>
            <button class="btn-icon" id="reset-view" title="Reset View" aria-label="Reset image view">
                <i class="ph ph-arrows-in" aria-hidden="true"></i>
            </button>
            <button class="btn-icon" id="fullscreen-image" title="Fullscreen" aria-label="Toggle fullscreen">
                <i class="ph ph-arrows-out" aria-hidden="true"></i>
            </button>
        `;

        const zoomLabel = controls.querySelector('#zoom-label');

        controls.querySelector('.image-gallery-prev')?.addEventListener('click', () => this._navigateImage(-1));
        controls.querySelector('.image-gallery-next')?.addEventListener('click', () => this._navigateImage(1));

        controls.querySelector('#zoom-in').addEventListener('click', () => {
            scale = Math.min(5, scale + 0.25);
            updateTransform();
        });

        controls.querySelector('#zoom-out').addEventListener('click', () => {
            scale = Math.max(0.5, scale - 0.25);
            updateTransform();
        });

        controls.querySelector('#rotate-left').addEventListener('click', () => {
            rotation -= 90;
            updateTransform();
        });

        controls.querySelector('#rotate-right').addEventListener('click', () => {
            rotation += 90;
            updateTransform();
        });

        controls.querySelector('#reset-view').addEventListener('click', () => {
            scale = 1;
            rotation = 0;
            posX = 0;
            posY = 0;
            updateTransform();
        });

        controls.querySelector('#fullscreen-image').addEventListener('click', () => {
            if (!document.fullscreenElement) {
                container.requestFullscreen?.();
            } else {
                document.exitFullscreen?.();
            }
        });

        wrapper.appendChild(img);
        wrapper.appendChild(controls);

        container.style.overflow = 'hidden';
        container.style.display = 'flex';
        container.style.alignItems = 'center';
        container.style.justifyContent = 'center';

        container.appendChild(wrapper);
    },

    _createAudioFallback() {
        const div = document.createElement('div');
        div.className = 'audio-fallback';
        div.innerHTML = '<i class="ph ph-music-note" aria-hidden="true"></i>';
        return div;
    }
};
