const mergeOIDCClaims = (idTokenClaims = {}, userinfo = {}) => ({
    ...idTokenClaims,
    ...userinfo,
});

const extractGroupClaim = (claims, attribute) => {
    if (!attribute) return [];

    const raw = claims?.[attribute];
    if (!raw) return [];

    if (Array.isArray(raw)) return raw.map(String);
    if (typeof raw === "string") return raw.split(/[,\s]+/).filter(Boolean);

    return [];
};

const resolveMappedRoles = (groups, mappings) => {
    const groupSet = new Set(groups);
    const roleByOrgId = new Map();

    for (const mapping of mappings) {
        if (!groupSet.has(mapping.value)) continue;

        const role = mapping.role === "owner" ? "owner" : "member";
        if (role === "owner" || !roleByOrgId.has(mapping.organizationId)) {
            roleByOrgId.set(mapping.organizationId, role);
        }
    }

    return roleByOrgId;
};

const syncMappedMembership = async (accountId, mapping, models) => {
    const [organizationId, role] = mapping;
    const organization = await models.organization.findByPk(organizationId);
    if (!organization) return null;

    const [membership, created] = await models.member.findOrCreate({
        where: { organizationId: organization.id, accountId },
        defaults: { role, status: "active", invitedBy: accountId, managedByOidc: true },
    });

    if (!created && membership.managedByOidc && membership.role !== role) {
        await models.member.update({ role }, { where: { organizationId: organization.id, accountId } });
    }

    return organization.id;
};

const removeStaleMembership = async (accountId, membership, dependencies) => {
    const where = { organizationId: membership.organizationId, accountId };
    await dependencies.memberModel.destroy({ where });
    await dependencies.permissionModel.destroy({ where });
    dependencies.revokeAccess(membership.organizationId, accountId);

    dependencies.logger.system("Removed OIDC-managed organization membership no longer matched by group claims", {
        accountId, organizationId: membership.organizationId,
    });
};

const syncOrganizationMemberships = async (accountId, groups, provider, dependencies = {}) => {
    const organizationModel = dependencies.organizationModel || require("../models/Organization");
    const memberModel = dependencies.memberModel || require("../models/OrganizationMember");
    const permissionModel = dependencies.permissionModel || require("../models/OrganizationMemberPermission");
    const revokeAccess = dependencies.revokeAccess
        || require("../controllers/liveSession").revokeLiveSessionAccess;
    const log = dependencies.logger || require("./logger");
    const mappings = Array.isArray(provider.groupMappings) ? provider.groupMappings : [];
    const roleByOrgId = resolveMappedRoles(groups, mappings);
    const matchedOrganizationIds = await Promise.all(
        [...roleByOrgId].map(mapping => syncMappedMembership(accountId, mapping, {
            organization: organizationModel,
            member: memberModel,
        })),
    );
    const matchedOrgIds = new Set(matchedOrganizationIds.filter(id => id !== null));

    const managedMemberships = await memberModel.findAll({ where: { accountId, managedByOidc: true } });
    const staleMemberships = managedMemberships.filter(membership => (
        !matchedOrgIds.has(membership.organizationId) && membership.role !== "owner"
    ));

    await Promise.all(staleMemberships.map(membership => removeStaleMembership(accountId, membership, {
        memberModel,
        permissionModel,
        revokeAccess,
        logger: log,
    })));
};

const syncAdminGroupMembership = async (accountId, groups, provider, dependencies = {}) => {
    if (!provider.adminGroup) return;

    const groupModel = dependencies.groupModel || require("../models/PermissionGroup");
    const groupMemberModel = dependencies.groupMemberModel || require("../models/GroupMember");
    const permissionUtils = dependencies.permissionUtils || require("./permission");
    const log = dependencies.logger || require("./logger");

    const adminGroups = await groupModel.findAll({ where: { isAdmin: true }, order: [["sortOrder", "ASC"], ["id", "ASC"]] });
    if (!adminGroups.length) {
        log.warn("OIDC admin group is configured but no admin permission group exists", { providerId: provider.id });
        return;
    }

    const adminGroupIds = adminGroups.map(group => group.id);
    const memberships = await groupMemberModel.findAll({ where: { accountId } });
    const adminMemberships = memberships.filter(membership => adminGroupIds.includes(membership.groupId));

    if (groups.includes(provider.adminGroup)) {
        if (adminMemberships.length) return;

        await groupMemberModel.create({ groupId: adminGroups[0].id, accountId, managedByOidc: true });
        log.system("Granted administrator access from OIDC group claim", { accountId, providerId: provider.id });
        return;
    }

    const managed = adminMemberships.filter(membership => membership.managedByOidc);
    if (!managed.length) return;

    // Keep the admin if they were also made admin by hand, and never remove the last admin
    const keepsManualAdmin = adminMemberships.some(membership => !membership.managedByOidc);
    if (!keepsManualAdmin && await permissionUtils.countAdmins() <= 1) {
        log.warn("Kept OIDC-managed administrator access because it belongs to the last administrator", { accountId });
        return;
    }

    await Promise.all(managed.map(membership => groupMemberModel.destroy({
        where: { groupId: membership.groupId, accountId, managedByOidc: true },
    })));
    log.system("Removed OIDC-managed administrator access no longer matched by group claims", {
        accountId, providerId: provider.id,
    });
};

module.exports = {
    extractGroupClaim,
    mergeOIDCClaims,
    resolveMappedRoles,
    syncOrganizationMemberships,
    syncAdminGroupMembership,
};
