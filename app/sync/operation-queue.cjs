function createSyncOperationQueue() {
  let tail = Promise.resolve();
  return function run(operation) {
    const result = tail.then(operation);
    tail = result.then(() => {}, () => {});
    return result;
  };
}

module.exports = { createSyncOperationQueue };
