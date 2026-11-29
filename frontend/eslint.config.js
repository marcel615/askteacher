import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['scripts/*.mjs'],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['**/*.{js,jsx}'],
    extends: [js.configs.recommended],
    languageOptions: {
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommended],
  },
  {
    files: ['**/*.{js,jsx}', 'src/**/*.{ts,tsx}'],
    extends: [
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    name: 'askteacher/data-and-session-boundary',
    files: ['src/{api,types,utils}/**/*.{ts,tsx}', 'src/auth/{session,authSession}.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          regex: '(?:^|/)(?:component|routes)(?:/|$)|(?:^|/)(?:[^/]+Page|App|main|AuthBoundary)(?:\\.[jt]sx?)?$',
          message: 'API, session and shared data modules must stay independent of the UI.',
        }],
      }],
    },
  },
  {
    name: 'askteacher/ui-transport-boundary',
    files: [
      'src/{*Page,App,main}.{ts,tsx}',
      'src/{component,routes}/**/*.{ts,tsx}',
      'src/auth/AuthBoundary.tsx',
    ],
    rules: {
      'no-restricted-globals': ['error', {
        checkGlobalObject: true,
        globals: [
          { name: 'fetch', message: 'Use a feature API or the session API for HTTP requests.' },
          { name: 'XMLHttpRequest', message: 'Use a feature API or the session API for HTTP requests.' },
        ],
      }],
      'no-restricted-imports': ['error', {
        paths: [{
          name: 'axios',
          allowImportNames: ['isAxiosError'],
          allowTypeImports: true,
          message: 'Use a feature API or the session API for HTTP requests.',
        }],
        patterns: [{
          regex: '(?:^|/)api/(?:\\./)*api(?:\\.[jt]sx?)?$',
          message: 'Use a feature API or the session API instead of the raw HTTP client.',
        }],
      }],
    },
  },
])
