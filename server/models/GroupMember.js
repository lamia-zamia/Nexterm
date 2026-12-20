const Sequelize = require("sequelize");
const db = require("../utils/database");

module.exports = db.define("group_members", {
    groupId: {
        type: Sequelize.INTEGER,
        primaryKey: true,
        allowNull: false,
    },
    accountId: {
        type: Sequelize.INTEGER,
        primaryKey: true,
        allowNull: false,
    },
    managedByOidc: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
}, { freezeTableName: true, createdAt: false, updatedAt: false });
