import ts from 'typescript-eslint'
import vue from 'eslint-plugin-vue'
export default [
 ...vue.configs['flat/essential'],
 {files:['src/**/*.ts'],languageOptions:{parser:ts.parser}},
 {files:['src/**/*.vue'],languageOptions:{parserOptions:{parser:ts.parser}},rules:{'vue/no-v-html':'off'}},
 {files:['src/**/*.{vue,ts}'],plugins:{'@typescript-eslint':ts.plugin},rules:{'@typescript-eslint/no-unused-vars':['error',{argsIgnorePattern:'^_'}],'no-constant-condition':'error','no-dupe-keys':'error','no-unreachable':'error','no-async-promise-executor':'error'}}
]
