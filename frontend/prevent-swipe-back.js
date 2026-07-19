(function() {
  'use strict';

  let isDragging = false;
  let hasSelection = false;

  function isModalOpen() {
    return document.getElementById('modal')?.classList.contains('open') ||
           document.getElementById('lightbox')?.classList.contains('open') ||
           document.getElementById('pdfOverlay')?.classList.contains('open');
  }

  document.addEventListener('mousedown', function(e) {
    isDragging = true;
    hasSelection = false;
  }, true);

  document.addEventListener('selectionchange', function() {
    const selection = window.getSelection();
    hasSelection = selection && selection.toString().length > 0;
  });

  document.addEventListener('mousemove', function(e) {
    if (isModalOpen()) return;
    if (isDragging || hasSelection) {
      if (e.clientX <= 5) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        return false;
      }
    }
  }, { capture: true, passive: false });

  document.addEventListener('mouseup', function() {
    isDragging = false;
  }, true);

  document.addEventListener('dragstart', function(e) {
    if (isModalOpen()) return;
    if (hasSelection) {
      e.preventDefault();
      return false;
    }
  }, true);

  let supportsHistory = !!(window.history && history.pushState);
  if (supportsHistory) {
    history.pushState(null, null, location.href);
    window.addEventListener('popstate', function(e) {
      if (isModalOpen()) {
        // The open overlay pushed its own history entry; close it now and stay on this page.
        const lightbox = document.getElementById('lightbox');
        const pdfOverlay = document.getElementById('pdfOverlay');
        const modal = document.getElementById('modal');
        if (lightbox?.classList.contains('open') && typeof window.closeLightbox === 'function') {
          window.closeLightbox();
        } else if (pdfOverlay?.classList.contains('open') && typeof window.closePdfOverlay === 'function') {
          window.closePdfOverlay();
        } else if (modal?.classList.contains('open') && typeof window.closeModal === 'function') {
          window.closeModal();
        }
        return;
      }
      // Jeśli aktywna selekcja lub drag — zablokuj (ochrona przed myszkowym wstecz)
      if (hasSelection || isDragging) {
        history.pushState(null, null, location.href);
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      // Gest/przycisk wstecz → nawigacja appki
      if (typeof window.goBack === 'function') {
        window.goBack();
      } else {
        window.location.href = 'halls.html';
      }
    });
  }

  let touchStartX = 0;
  let isTouching = false;

  document.addEventListener('touchstart', function(e) {
    if (isModalOpen()) return;
    touchStartX = e.touches[0].clientX;
    isTouching = true;
  }, { passive: false });

  document.addEventListener('touchmove', function(e) {
    if (isModalOpen()) return;
    if (!isTouching) return;
  }, { passive: false });

  document.addEventListener('touchend', function() {
    isTouching = false;
  }, { passive: false });

  document.addEventListener('overscroll', function(e) {
    if (isModalOpen()) return;
    e.preventDefault();
  }, { passive: false });

  document.addEventListener('gesturestart', function(e) {
    e.preventDefault();
  }, { passive: false });

  document.addEventListener('gesturechange', function(e) {
    e.preventDefault();
  }, { passive: false });

  document.addEventListener('gestureend', function(e) {
    e.preventDefault();
  }, { passive: false });

  console.log('✓ Ochrona przed gestem "cofnij" załadowana');
})();