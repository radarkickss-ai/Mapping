import type { ExpoConfig } from 'expo/config';

/**
 * Expo-configuratie. Publieke waarden komen uit EXPO_PUBLIC_*-variabelen (zie .env.example).
 * Geheime API-sleutels horen NIET in de app: alle geocodering/routering loopt via de backend.
 */
const config: ExpoConfig = {
  name: 'SwiftRoute AI',
  slug: 'swiftroute-ai',
  scheme: 'swiftroute',
  version: '0.1.0',
  orientation: 'portrait',
  userInterfaceStyle: 'dark',
  icon: './assets/icon.png',
  backgroundColor: '#0b0d10',
  ios: {
    bundleIdentifier: process.env.IOS_BUNDLE_ID ?? 'ai.swiftroute.app',
    supportsTablet: true,
    infoPlist: {
      NSLocationWhenInUseUsageDescription: 'SwiftRoute AI gebruikt je locatie om je route te tonen, je naar de volgende stop te navigeren en de route vanaf je positie te herberekenen.',
      NSCameraUsageDescription: 'SwiftRoute AI gebruikt de camera voor een foto als afleverbewijs.',
      NSPhotoLibraryUsageDescription: 'SwiftRoute AI gebruikt je foto’s om een afleverbewijs toe te voegen.',
      LSApplicationQueriesSchemes: ['comgooglemaps', 'maps', 'waze'],
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: 'ai.swiftroute.app',
    permissions: ['ACCESS_FINE_LOCATION', 'CAMERA'],
    config: { googleMaps: { apiKey: process.env.ANDROID_GOOGLE_MAPS_KEY } },
  },
  plugins: [
    'expo-router',
    ['expo-splash-screen', { image: './assets/splash-icon.png', imageWidth: 160, backgroundColor: '#0b0d10' }],
    'expo-secure-store',
    ['expo-location', { locationWhenInUsePermission: 'SwiftRoute AI gebruikt je locatie voor navigatie naar je volgende stop.' }],
    ['expo-image-picker', { cameraPermission: 'SwiftRoute AI gebruikt de camera voor een foto als afleverbewijs.' }],
    ['expo-notifications', { color: '#1ff28a' }],
  ],
  experiments: { typedRoutes: false },
  extra: { eas: { projectId: process.env.EAS_PROJECT_ID } },
};

export default config;
