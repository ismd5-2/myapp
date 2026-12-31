"use strict";
const { Segment } = require("../../models/Facebook");
const { check } = require("./agentPolicy");
module.exports = require("../mcp/mediaSegments")(Segment, check);
