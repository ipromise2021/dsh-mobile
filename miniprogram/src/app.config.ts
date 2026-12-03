export default defineAppConfig({
  pages: [
    'pages/pairing/index',
    'pages/workspace/index',
    'pages/conversation/index',
    'pages/settings/index',
  ],
  darkmode: true,
  themeLocation: 'theme.json',
  resizable: true,
  lazyCodeLoading: 'requiredComponents',
  window: {
    pageOrientation: 'auto',
    navigationStyle: 'custom',
    backgroundColor: '@bgColor',
    backgroundTextStyle: '@bgTxtStyle',
  },
})
