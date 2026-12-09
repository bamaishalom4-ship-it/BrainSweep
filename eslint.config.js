import js from '@eslint/js';
import globals from 'globals';

export default [
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'test-results/**',
      'playwright-report/**',
      'apps-script/**',
      'google-apps-script.js',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: {
        ...globals.browser,
        BRAINSWEEP_CONFIG: 'writable',
        BrainSweepAnalytics: 'writable',
      },
    },
    rules: {
      'no-unused-vars': 'warn',
      'no-empty': 'warn',
      'no-control-regex': 'warn',
    },
  },
  {
    files: ['sw.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: {
        ...globals.serviceworker,
      },
    },
  },
  {
    files: ['eslint.config.js', 'playwright.config.js', 'vitest.config.js', 'tests/**/*.js', 'scripts/**/*.mjs', 'src/**/*.js', 'api/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
  },
];
