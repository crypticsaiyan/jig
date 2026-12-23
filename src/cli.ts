// entry point; index.tsx can't load without an API key, and doctor must

if (process.argv[2] === "doctor") {
  const { runDoctor } = await import("./doctor");
  process.exit(await runDoctor());
}
await import("./index");

export {};
