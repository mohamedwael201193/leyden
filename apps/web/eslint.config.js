import tseslint from 'typescript-eslint';

export default tseslint.config({ ignores: ['dist', '*.local.mjs'] }, ...tseslint.configs.recommended);
