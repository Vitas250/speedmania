export async function load(url, context, next) {
  const result = await next(url, context);
  if (url.includes("/src/") && result.source) {
    const text = String(result.source).replaceAll("import.meta.env", '({ DEV: false, BASE_URL: "/" })');
    return { ...result, source: text };
  }
  return result;
}
