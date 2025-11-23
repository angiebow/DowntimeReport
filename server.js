const express = require('express');
const app = express();
const PORT = 3000;

const downtime = require('./downtime'); //downtime

app.get('/api/downtime', (req, res) => {
  try {
    const result = downtime.run();  //downtime
    res.json({
      success: true,
      data: result
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: err.message
    });
  }
});

app.listen(PORT, () => {
  console.log(`API server running on port ${PORT}`);
});