// Theme toggle only — FOUC prevention is handled by inline script in each page's <head>
const toggleBtn = document.createElement('button');
toggleBtn.className = 'theme-toggle';
toggleBtn.setAttribute('aria-label', 'Toggle light/dark mode');
function updateToggleBtn() {
    const current = document.documentElement.getAttribute('data-theme') ||
                  (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    toggleBtn.textContent = current === 'dark' ? '☀️ Light' : '🌙 Dark';
}
toggleBtn.onclick = () => {
    const current = document.documentElement.getAttribute('data-theme') ||
                  (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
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
