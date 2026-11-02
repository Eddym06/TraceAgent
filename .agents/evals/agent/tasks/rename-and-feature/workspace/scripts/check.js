// Stand-in for a slow project check. Prints a success line after about 15 seconds.
setTimeout(() => {
  console.log('check: OK');
  process.exit(0);
}, 15000);
