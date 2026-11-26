// Shared page behavior and page-specific features live here for this small site.
const themeButtons = document.querySelectorAll('.theme-toggle');
const currentYearElements = document.querySelectorAll('.current-year');

currentYearElements.forEach((element) => {
    element.textContent = new Date().getFullYear();
});

function updateThemeButton(theme) {
    themeButtons.forEach((button) => {
        const switchingTo = theme === 'light' ? 'dark' : 'light';
        button.setAttribute('aria-label', `Switch to ${switchingTo} theme`);
        const label = document.createElement('span');
        label.textContent = 'Theme';
        button.replaceChildren(
            document.createTextNode(theme === 'light' ? '🌙 ' : '☀️ '),
            label
        );
    });
}

function saveTheme(theme) {
    document.documentElement.dataset.theme = theme;
    try {
        localStorage.setItem('watchlist-theme', theme);
    } catch (error) {
        // Theme switching still works until the page closes if storage is unavailable.
        console.warn('Could not save the selected theme to browser storage.', error);
    }
    updateThemeButton(theme);
}

themeButtons.forEach((button) => {
    button.addEventListener('click', () => {
        const currentTheme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
        saveTheme(currentTheme === 'light' ? 'dark' : 'light');
    });
});
updateThemeButton(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

const watchlistForm = document.querySelector('#watchlist-form');
if (watchlistForm) {
    setupHomePage();
} else {
    setupSecondaryAccountBar();
}

const contactForm = document.querySelector('#contact-form');
if (contactForm) {
    setupContactPage();
}

async function requestJson(url, options = {}) {
    const response = await fetch(url, {
        ...options,
        headers: {
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            ...options.headers
        }
    });

    const data = await response.json();
    if (!response.ok) {
        const requestError = new Error(data.error || 'The request could not be completed.');
        requestError.status = response.status;
        throw requestError;
    }
    return data;
}

function setupSecondaryAccountBar() {
    const accountBar = document.querySelector('#nav-account');
    const accountName = document.querySelector('#account-name');
    const logoutButton = document.querySelector('#logout-button');

    requestJson('/api/session')
        .then((sessionData) => {
            if (!sessionData.authenticated) return;
            accountName.textContent = sessionData.loginId;
            accountBar.hidden = false;
        })
        .catch((error) => console.error('Could not check the current session:', error));

    logoutButton.addEventListener('click', async () => {
        logoutButton.disabled = true;
        try {
            await requestJson('/api/logout', { method: 'POST' });
            window.location.href = 'index.html';
        } catch (error) {
            console.error('Could not log out:', error);
            window.alert(error.message);
            logoutButton.disabled = false;
        }
    });
}

function setupHomePage() {
    const authPanel = document.querySelector('#auth-panel');
    const privateContent = document.querySelector('#private-content');
    const authMessage = document.querySelector('#auth-message');
    const loginForm = document.querySelector('#login-form');
    const registerForm = document.querySelector('#register-form');
    const loginTab = document.querySelector('#show-login');
    const registerTab = document.querySelector('#show-register');
    const accountBar = document.querySelector('#nav-account');
    const accountName = document.querySelector('#account-name');
    let watchlistController = null;

    function showAuthMessage(message, isError = true) {
        authMessage.textContent = message;
        authMessage.className = isError
            ? 'form-message error-message'
            : 'form-message success-message';
    }

    function setAuthMode(mode) {
        const registering = mode === 'register';
        loginForm.hidden = registering;
        registerForm.hidden = !registering;
        document.querySelector('#auth-heading').textContent = registering ? 'Create your account' : 'Welcome back';
        loginTab.classList.toggle('active', !registering);
        registerTab.classList.toggle('active', registering);
        loginTab.setAttribute('aria-pressed', String(!registering));
        registerTab.setAttribute('aria-pressed', String(registering));
        showAuthMessage('');
    }

    function showSignedOut(message = '') {
        if (watchlistController) watchlistController.clear();
        privateContent.hidden = true;
        authPanel.hidden = false;
        accountBar.hidden = true;
        accountName.textContent = '';
        showAuthMessage(message, message !== 'You have been logged out.');
    }

    async function showSignedIn(loginId) {
        authPanel.hidden = true;
        privateContent.hidden = false;
        accountBar.hidden = false;
        accountName.textContent = loginId;
        if (watchlistController) {
            await watchlistController.loadTitles();
        } else {
            watchlistController = setupWatchlistPage();
        }
    }

    async function submitAccountForm(form, endpoint) {
        const submitButton = form.querySelector('button[type="submit"]');
        const loginId = form.querySelector('[name="loginId"]').value.trim();
        const password = form.querySelector('[name="password"]').value;
        showAuthMessage('');
        submitButton.disabled = true;

        try {
            const result = await requestJson(endpoint, {
                method: 'POST',
                body: JSON.stringify({ loginId, password })
            });
            form.reset();
            await showSignedIn(result.loginId);
        } catch (error) {
            showAuthMessage(error.message);
        } finally {
            submitButton.disabled = false;
        }
    }

    loginTab.addEventListener('click', () => setAuthMode('login'));
    registerTab.addEventListener('click', () => setAuthMode('register'));
    loginForm.addEventListener('submit', (event) => {
        event.preventDefault();
        submitAccountForm(loginForm, '/api/login');
    });
    registerForm.addEventListener('submit', (event) => {
        event.preventDefault();
        submitAccountForm(registerForm, '/api/register');
    });
    document.querySelector('#logout-button').addEventListener('click', async () => {
        const logoutButton = document.querySelector('#logout-button');
        logoutButton.disabled = true;
        try {
            await requestJson('/api/logout', { method: 'POST' });
            setAuthMode('login');
            showSignedOut('You have been logged out.');
        } catch (error) {
            showAuthMessage(error.message);
        } finally {
            logoutButton.disabled = false;
        }
    });

    // If a server-side session expires, remove any old private cards from the page.
    window.addEventListener('watchlist-session-expired', () => {
        showSignedOut('Your session expired. Please log in again.');
    });

    requestJson('/api/session')
        .then((sessionData) => {
            if (sessionData.authenticated) {
                showSignedIn(sessionData.loginId);
            } else {
                showSignedOut();
            }
        })
        .catch((error) => showAuthMessage(error.message));
}

function setupWatchlistPage() {
    const itemList = document.querySelector('#watchlist-items');
    const emptyState = document.querySelector('#empty-state');
    const formError = document.querySelector('#form-error');
    const listMessage = document.querySelector('#list-message');
    const formHeading = document.querySelector('#form-heading');
    const submitButton = document.querySelector('#submit-item');
    const cancelButton = document.querySelector('#cancel-edit');
    const searchInput = document.querySelector('#search');
    const statusFilter = document.querySelector('#status-filter');
    const typeFilter = document.querySelector('#type-filter');
    const sortOrder = document.querySelector('#sort-order');
    let titles = [];

    async function loadTitles() {
        listMessage.textContent = 'Loading your watchlist…';
        listMessage.className = 'form-message';
        try {
            titles = await requestJson('/api/watchlist');
            listMessage.textContent = '';
            updateSummary();
            renderTitles();
        } catch (error) {
            if (handleUnauthorized(error)) return;
            listMessage.textContent = error.message;
            listMessage.className = 'form-message error-message';
            itemList.replaceChildren();
            emptyState.hidden = true;
        }
    }

    function updateSummary() {
        document.querySelector('#total-count').textContent = titles.length;
        document.querySelector('#plan-count').textContent = titles.filter((item) => item.status === 'Plan to Watch').length;
        document.querySelector('#watching-count').textContent = titles.filter((item) => item.status === 'Watching').length;
        document.querySelector('#completed-count').textContent = titles.filter((item) => item.status === 'Completed').length;
    }

    function getVisibleTitles() {
        const searchTerm = searchInput.value.trim().toLowerCase();
        const selectedStatus = statusFilter.value;
        const selectedType = typeFilter.value;
        const visibleTitles = titles.filter((item) => {
            const matchesSearch = item.title.toLowerCase().includes(searchTerm)
                || item.genre.toLowerCase().includes(searchTerm);
            const matchesStatus = selectedStatus === 'All' || item.status === selectedStatus;
            const matchesType = selectedType === 'All' || item.type === selectedType;
            return matchesSearch && matchesStatus && matchesType;
        });

        if (sortOrder.value === 'title') {
            visibleTitles.sort((first, second) => first.title.localeCompare(second.title));
        } else if (sortOrder.value === 'rating') {
            visibleTitles.sort((first, second) => (second.rating || 0) - (first.rating || 0));
        } else {
            visibleTitles.sort((first, second) => second.id - first.id);
        }
        return visibleTitles;
    }

    function makeElement(tagName, className, text) {
        const element = document.createElement(tagName);
        if (className) element.className = className;
        if (text !== undefined) element.textContent = text;
        return element;
    }

    function renderTitles() {
        const visibleTitles = getVisibleTitles();
        itemList.replaceChildren();
        document.querySelector('#shown-count').textContent = `${visibleTitles.length} ${visibleTitles.length === 1 ? 'title' : 'titles'}`;
        emptyState.hidden = visibleTitles.length > 0;
        if (visibleTitles.length === 0) {
            const hasFilters = searchInput.value || statusFilter.value !== 'All' || typeFilter.value !== 'All';
            emptyState.querySelector('h3').textContent = hasFilters ? 'No matching titles' : 'Your next story starts here';
            emptyState.querySelector('p').textContent = hasFilters
                ? 'Try changing your search or filters.'
                : 'Add a title with the form and it’ll appear in your collection.';
            return;
        }

        visibleTitles.forEach((item) => itemList.append(makeTitleCard(item)));
    }

    function makeTitleCard(item) {
        const card = makeElement('article', 'watch-card');
        const top = makeElement('div', 'watch-card-top');
        const titleGroup = makeElement('div');
        const title = makeElement('h3', '', item.title);
        const type = makeElement('p', 'watch-type', item.type);
        const badgeClass = `status-badge status-${item.status.toLowerCase().replaceAll(' ', '-')}`;
        const badge = makeElement('span', badgeClass, item.status);
        titleGroup.append(title, type);
        top.append(titleGroup, badge);
        card.append(top);

        const meta = makeElement('div', 'watch-meta');
        if (item.genre) meta.append(makeElement('span', '', `◈ ${item.genre}`));
        if (item.rating !== null) meta.append(makeElement('span', '', `★ ${item.rating}/10`));
        if (meta.childElementCount > 0) card.append(meta);
        if (item.notes) card.append(makeElement('p', 'watch-notes', item.notes));

        const controls = makeElement('div', 'card-controls');
        const quickStatus = document.createElement('select');
        quickStatus.setAttribute('aria-label', `Change status for ${item.title}`);
        ['Plan to Watch', 'Watching', 'Completed'].forEach((status) => {
            const option = document.createElement('option');
            option.value = status;
            option.textContent = status;
            option.selected = status === item.status;
            quickStatus.append(option);
        });
        quickStatus.addEventListener('change', () => updateTitle(item.id, { ...item, status: quickStatus.value }));

        const actions = makeElement('div', 'card-actions');
        const editButton = makeElement('button', 'text-button', 'Edit');
        editButton.type = 'button';
        editButton.addEventListener('click', () => startEditing(item));
        const deleteButton = makeElement('button', 'text-button delete-button', 'Delete');
        deleteButton.type = 'button';
        deleteButton.addEventListener('click', () => deleteTitle(item));
        actions.append(editButton, deleteButton);
        controls.append(quickStatus, actions);
        card.append(controls);
        return card;
    }

    function showFormError(message) {
        formError.textContent = message;
        formError.className = message ? 'form-message error-message' : 'form-message';
    }

    function getFormItem() {
        return {
            title: document.querySelector('#title').value.trim(),
            type: document.querySelector('#type').value,
            genre: document.querySelector('#genre').value.trim(),
            rating: document.querySelector('#rating').value,
            status: document.querySelector('#status').value,
            notes: document.querySelector('#notes').value.trim()
        };
    }

    function validateFormItem(item) {
        if (!item.title) return 'Please enter a title.';
        if (item.rating !== '' && (!Number.isFinite(Number(item.rating)) || Number(item.rating) < 1 || Number(item.rating) > 10)) {
            return 'Rating must be a number from 1 to 10.';
        }
        return '';
    }

    function resetForm() {
        watchlistForm.reset();
        document.querySelector('#item-id').value = '';
        formHeading.textContent = 'Add a title';
        submitButton.textContent = 'Add to watchlist';
        cancelButton.hidden = true;
        showFormError('');
    }

    function startEditing(item) {
        document.querySelector('#item-id').value = item.id;
        document.querySelector('#title').value = item.title;
        document.querySelector('#type').value = item.type;
        document.querySelector('#genre').value = item.genre;
        document.querySelector('#rating').value = item.rating ?? '';
        document.querySelector('#status').value = item.status;
        document.querySelector('#notes').value = item.notes;
        formHeading.textContent = 'Edit title';
        submitButton.textContent = 'Save changes';
        cancelButton.hidden = false;
        showFormError('');
        document.querySelector('#title').focus();
        watchlistForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    async function updateTitle(id, item) {
        try {
            await requestJson(`/api/watchlist/${id}`, {
                method: 'PUT',
                body: JSON.stringify(item)
            });
            await loadTitles();
        } catch (error) {
            handleUnauthorized(error);
            listMessage.textContent = error.message;
            listMessage.className = 'form-message error-message';
            await loadTitles();
        }
    }

    async function deleteTitle(item) {
        if (!window.confirm(`Delete "${item.title}" from your watchlist?`)) return;
        try {
            await requestJson(`/api/watchlist/${item.id}`, { method: 'DELETE' });
            listMessage.textContent = 'Title deleted.';
            listMessage.className = 'form-message success-message';
            await loadTitles();
        } catch (error) {
            handleUnauthorized(error);
            listMessage.textContent = error.message;
            listMessage.className = 'form-message error-message';
        }
    }

    watchlistForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const item = getFormItem();
        const validationError = validateFormItem(item);
        if (validationError) {
            showFormError(validationError);
            return;
        }

        const id = document.querySelector('#item-id').value;
        submitButton.disabled = true;
        showFormError('');
        try {
            await requestJson(id ? `/api/watchlist/${id}` : '/api/watchlist', {
                method: id ? 'PUT' : 'POST',
                body: JSON.stringify(item)
            });
            resetForm();
            listMessage.textContent = id ? 'Title updated.' : 'Title added to your watchlist.';
            listMessage.className = 'form-message success-message';
            await loadTitles();
        } catch (error) {
            handleUnauthorized(error);
            showFormError(error.message);
        } finally {
            submitButton.disabled = false;
        }
    });

    cancelButton.addEventListener('click', resetForm);
    [searchInput, statusFilter, typeFilter, sortOrder].forEach((control) => {
        control.addEventListener('input', renderTitles);
        control.addEventListener('change', renderTitles);
    });
    loadTitles();

    return {
        loadTitles,
        clear() {
            titles = [];
            resetForm();
            updateSummary();
            itemList.replaceChildren();
            document.querySelector('#shown-count').textContent = '0 titles';
            listMessage.textContent = '';
            emptyState.hidden = false;
        }
    };
}

function handleUnauthorized(error) {
    if (error.status !== 401) return false;
    window.dispatchEvent(new Event('watchlist-session-expired'));
    return true;
}

function setupContactPage() {
    const feedback = document.querySelector('#contact-feedback');
    const sendButton = document.querySelector('#send-message');

    contactForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        feedback.textContent = '';
        feedback.className = 'form-message';

        const messageData = {
            name: document.querySelector('#contact-name').value.trim(),
            email: document.querySelector('#contact-email').value.trim(),
            message: document.querySelector('#contact-message').value.trim()
        };

        if (!messageData.name || messageData.name.length > 100) {
            feedback.textContent = 'Please enter your name (up to 100 characters).';
        } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(messageData.email) || messageData.email.length > 254) {
            feedback.textContent = 'Please enter a valid email address.';
        } else if (!messageData.message || messageData.message.length > 2000) {
            feedback.textContent = 'Please enter a message (up to 2000 characters).';
        }
        if (feedback.textContent) {
            feedback.className = 'form-message error-message';
            return;
        }

        sendButton.disabled = true;
        sendButton.textContent = 'Sending…';
        try {
            const result = await requestJson('/api/messages', {
                method: 'POST',
                body: JSON.stringify(messageData)
            });
            feedback.textContent = result.message;
            feedback.className = 'form-message success-message';
            contactForm.reset();
        } catch (error) {
            feedback.textContent = error.message;
            feedback.className = 'form-message error-message';
        } finally {
            sendButton.disabled = false;
            const arrow = document.createElement('span');
            arrow.setAttribute('aria-hidden', 'true');
            arrow.textContent = '↗';
            sendButton.replaceChildren(document.createTextNode('Send message '), arrow);
        }
    });
}
