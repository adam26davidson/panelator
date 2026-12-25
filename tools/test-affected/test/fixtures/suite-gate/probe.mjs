// Test fixture: what a child process of the CLI stand-in sees of its parent's launch.
console.log(JSON.stringify({ execArgv: process.execArgv, argv: process.argv.slice(1), nodeOptions: process.env.NODE_OPTIONS ?? null }));
