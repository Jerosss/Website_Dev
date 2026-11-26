// Apply the saved theme before the page's stylesheets load to prevent a flash.
try {
    const savedTheme = localStorage.getItem('watchlist-theme');
    if (savedTheme === 'light' || savedTheme === 'dark') {
        document.documentElement.dataset.theme = savedTheme;
    }
} catch (error) {
    // The site still works with its default theme if browser storage is unavailable.
    console.warn('Could not read the saved theme from browser storage.', error);
}
