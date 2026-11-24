// Theme toggle only — FOUC prevention is handled by inline script in each page's <head>
const toggleBtn = document.createElement('button');
toggleBtn.className = 'theme-toggle';
toggleBtn.setAttribute('aria-label', 'Toggle light/dark mode');

function getCurrentTheme() {
    return document.documentElement.getAttribute('data-theme') ||
           (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
}

function updateToggleBtn() {
    const current = getCurrentTheme();
    toggleBtn.innerHTML = current === 'dark'
        ? '<span aria-hidden="true">☀️</span><span>Light</span>'
        : '<span aria-hidden="true">🌙</span><span>Dark</span>';
}

toggleBtn.onclick = () => {
    const current = getCurrentTheme();
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('theme', next); } catch (_) {}
    updateToggleBtn();
};

document.addEventListener('DOMContentLoaded', () => {
    updateToggleBtn();
    const headerRow = document.querySelector('.header-row');
    const header = document.querySelector('header');
    const target = headerRow || header || document.body;
    target.appendChild(toggleBtn);
});
