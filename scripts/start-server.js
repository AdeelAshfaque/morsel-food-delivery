const app = require("../app");

app.locals.ready.then(() => {
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => console.log(`Morsel is listening on http://localhost:${port}`));
}).catch(error => {
  console.error("Could not initialize the database.", error);
  process.exitCode = 1;
});
