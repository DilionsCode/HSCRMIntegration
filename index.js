const path = require('node:path');
const express = require('express');
require('dotenv').config({ quiet: true });

const app = express();
app.set('view engine', 'pug');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (req, res) => res.send('Client Project Manager'));
app.listen(Number(process.env.PORT || 3000), '127.0.0.1', () => {
    console.log('Client Project Manager is running.');
});
