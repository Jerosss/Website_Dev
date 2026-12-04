const path = require('node:path');
const express = require('express');
const createApp = require('./app');

const projectRoot = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(projectRoot, '.env') });

const staticMiddleware = express.Router();
for (const folder of ['Images', 'CSS-File', 'JavaScript']) {
    staticMiddleware.use(`/${folder}`, express.static(path.join(projectRoot, folder)));
}
for (const page of ['index.html', 'about.html', 'contact.html']) {
    staticMiddleware.get(`/${page}`, (request, response) => response.sendFile(path.join(projectRoot, page)));
}
staticMiddleware.get('/', (request, response) => response.sendFile(path.join(projectRoot, 'index.html')));

const app = createApp({
    database: require('./database'),
    sessionSecret: process.env.SESSION_SECRET,
    secureCookies: process.env.NODE_ENV === 'production',
    staticMiddleware
});
const port = process.env.PORT || 3000;
app.listen(port, () => {
    console.log(`Watchlist Manager is running at http://localhost:${port}`);
});
