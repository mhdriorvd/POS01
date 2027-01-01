// Migration files are bundled as text by wrangler's Text rule (see wrangler.jsonc).
declare module '*.sql' {
  const sql: string;
  export default sql;
}
