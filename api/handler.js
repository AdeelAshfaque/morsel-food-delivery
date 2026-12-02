const app = require("../app");

module.exports = (request, response) => {
  const url = new URL(request.url || "/", "http://localhost");
  const route = url.searchParams.get("__morsel_path");

  if (route !== null) {
    url.searchParams.delete("__morsel_path");
    const query = url.searchParams.toString();
    request.url = `/api/${route}${query ? `?${query}` : ""}`;
  }

  return app(request, response);
};
