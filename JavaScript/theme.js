(() => {
    const button = document.getElementById('theme-button');
    const root = document.documentElement;
    const preferenceKey = 'je-aether-theme';

    function applyTheme(dark) {
        root.dataset.theme = dark ? 'dark' : 'light';
        button.setAttribute('aria-pressed', String(dark));
        button.textContent = dark ? '☀' : '☾';
    }

    let dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    try {
        const saved = localStorage.getItem(preferenceKey);
        if (saved) dark = saved === 'dark';
    } catch {
        // The switch still works when a browser disables local storage.
    }
    applyTheme(dark);
    button.hidden = false;
    button.addEventListener('click', () => {
        applyTheme(root.dataset.theme !== 'dark');
        try {
            localStorage.setItem(preferenceKey, root.dataset.theme);
        } catch {
            // Keep the selected theme for this page.
        }
    });
})();
