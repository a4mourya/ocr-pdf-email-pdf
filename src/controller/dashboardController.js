const { countItemsByUser, listItemsByUser } = require('../models/itemModel');


async function getDashboard(req, res) {
    const userId = req.session.user.id;
    const [count, items] = await Promise.all([
        countItemsByUser(userId),
        listItemsByUser(userId),
    ]);


    res.render('dashboard', {
        title: 'Dashboard',
        count,
        items,
    });
}


module.exports = { getDashboard };