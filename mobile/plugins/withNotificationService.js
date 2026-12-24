// The iPhone's Notification Service Extension (plugins/notification-service): message notifications drawn as WhatsApp's,
// with the sender's photo (an iOS communication notification). ios/ is made by `expo prebuild`, so the target is added here
// and survives a fresh prebuild. Also: the Communication Notifications entitlement and INSendMessageIntent on the app.
// The extension's version and build must equal the app's for App Store upload: both come from app.json (version, ios.buildNumber).
const { withDangerousMod, withEntitlementsPlist, withInfoPlist, withXcodeProject } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const NAME = 'TamtimNotificationService';
const SRC = path.join(__dirname, 'notification-service');
const ENTITLEMENT = 'com.apple.developer.usernotifications.communication';

const withFiles = config => withDangerousMod(config, ['ios', async cfg => {
  const dir = path.join(cfg.modRequest.platformProjectRoot, NAME);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(SRC, 'NotificationService.swift'), path.join(dir, 'NotificationService.swift'));
  const plist = fs.readFileSync(path.join(SRC, 'Info.plist'), 'utf8')
    .replace('__VERSION__', cfg.version ?? '1.0.0').replace('__BUILD__', String(cfg.ios?.buildNumber ?? '1'));
  fs.writeFileSync(path.join(dir, 'Info.plist'), plist);
  // No entitlements of its own: Communication Notifications belongs to the app only (an extension asking for it fails signing).
  fs.writeFileSync(path.join(dir, `${NAME}.entitlements`), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict/>
</plist>
`);
  return cfg;
}]);

const withTarget = config => withXcodeProject(config, cfg => {
  const proj = cfg.modResults;
  if (proj.pbxTargetByName(NAME)) return cfg;   // already there (a prebuild without --clean)
  const bundle = `${cfg.ios.bundleIdentifier}.NotificationService`;
  const team = cfg.ios.appleTeamId;
  const group = proj.addPbxGroup(['NotificationService.swift', 'Info.plist', `${NAME}.entitlements`], NAME, NAME);
  const groups = proj.hash.project.objects.PBXGroup;
  for (const key of Object.keys(groups)) {
    if (typeof groups[key] === 'object' && groups[key].name === undefined && groups[key].path === undefined) proj.addToPbxGroup(group.uuid, key);
  }
  // The xcode library forgets these sections in a project that has none yet.
  const objects = proj.hash.project.objects;
  objects.PBXTargetDependency = objects.PBXTargetDependency || {};
  objects.PBXContainerItemProxy = objects.PBXContainerItemProxy || {};
  const target = proj.addTarget(NAME, 'app_extension', NAME, bundle);
  proj.addBuildPhase(['NotificationService.swift'], 'PBXSourcesBuildPhase', 'Sources', target.uuid);
  proj.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', target.uuid);
  proj.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid);
  const configs = proj.pbxXCBuildConfigurationSection();
  for (const key of Object.keys(configs)) {
    const bs = configs[key].buildSettings;
    if (!bs || bs.PRODUCT_NAME !== `"${NAME}"`) continue;
    Object.assign(bs, {
      DEVELOPMENT_TEAM: team, CODE_SIGN_STYLE: 'Automatic', CODE_SIGN_ENTITLEMENTS: `${NAME}/${NAME}.entitlements`,
      INFOPLIST_FILE: `${NAME}/Info.plist`, IPHONEOS_DEPLOYMENT_TARGET: '16.4', TARGETED_DEVICE_FAMILY: '"1,2"',
      SWIFT_VERSION: '5.0', PRODUCT_BUNDLE_IDENTIFIER: bundle, SKIP_INSTALL: 'YES', GENERATE_INFOPLIST_FILE: 'NO',
      LD_RUNPATH_SEARCH_PATHS: '"$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks"',
    });
  }
  if (team) proj.addTargetAttribute('DevelopmentTeam', team, target);
  return cfg;
});

module.exports = function withNotificationService(config) {
  config = withEntitlementsPlist(config, cfg => { cfg.modResults[ENTITLEMENT] = true; return cfg; });
  config = withInfoPlist(config, cfg => {
    const types = new Set(cfg.modResults.NSUserActivityTypes || []);
    types.add('INSendMessageIntent');   // the app takes the conversation iOS hands back from a communication notification
    cfg.modResults.NSUserActivityTypes = [...types];
    return cfg;
  });
  return withTarget(withFiles(config));
};
