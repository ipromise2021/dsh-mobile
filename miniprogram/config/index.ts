import { defineConfig } from '@tarojs/cli'

export default defineConfig<'webpack5'>({
  projectName: 'whaleness-miniprogram',
  designWidth: 750,
  deviceRatio: {640: 2.34 / 2, 750: 1, 828: 1.81 / 2},
  sourceRoot: 'src',
  outputRoot: 'dist',
  plugins: [],
  framework: 'react',
  compiler: 'webpack5',
  copy: {
    patterns: [
      { from: 'src/theme.json', to: 'dist/theme.json' },
    ],
    options: {},
  },
  mini: {postcss: {pxtransform: {enable: true}}},
})
