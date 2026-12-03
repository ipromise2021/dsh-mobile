export default defineAppConfig({
  pages: [
    'pages/pairing/index',
    'pages/workspace/index',
    'pages/conversation/index',
    'pages/settings/index',
  ],
  resizable: true,
  window: {
    pageOrientation: 'auto',
    navigationStyle: 'custom',
    backgroundColor: '#07182b',
    backgroundTextStyle: 'light',
  },
})
