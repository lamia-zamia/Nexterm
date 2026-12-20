module.exports = {
    async up(queryInterface, Sequelize) {
        const oidcColumns = await queryInterface.describeTable("oidc_providers");

        if (!oidcColumns.adminGroup) {
            await queryInterface.addColumn("oidc_providers", "adminGroup", {
                type: Sequelize.STRING,
                allowNull: true,
            });
        }

        const groupMemberColumns = await queryInterface.describeTable("group_members");

        if (!groupMemberColumns.managedByOidc) {
            await queryInterface.addColumn("group_members", "managedByOidc", {
                type: Sequelize.BOOLEAN,
                allowNull: false,
                defaultValue: false,
            });
        }
    },
};
