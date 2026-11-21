(() => {
    const menu = document.getElementById('menu-button');
    const nav = document.getElementById('primary-nav');
    const narrow = window.matchMedia('(max-width: 720px)');

    function setOpen(open) {
        nav.hidden = narrow.matches && !open;
        menu.setAttribute('aria-expanded', String(!nav.hidden));
    }

    menu.hidden = false;
    setOpen(false);
    narrow.addEventListener('change', () => setOpen(false));
    menu.addEventListener('click', () => setOpen(nav.hidden));
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && narrow.matches && !nav.hidden) {
            setOpen(false);
            menu.focus();
        }
    });
})();
