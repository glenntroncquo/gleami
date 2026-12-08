const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');
const { withNativewind } = require('nativewind/metro');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// Salon pins import the website's icon paths and marker rules.
config.watchFolders = [path.resolve(__dirname, '../marketplace-web/src/components/marketplace')];

module.exports = withNativewind(config);
