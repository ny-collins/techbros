document.addEventListener('click', (event) => {
    if (event.target.closest('[data-action="reload"]')) {
        location.reload();
    }
});
