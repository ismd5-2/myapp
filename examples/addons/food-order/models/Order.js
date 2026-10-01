/** Prices and menu labels are snapshotted at checkout; bearer keys are stored hashed. */
module.exports = host => {
  const schema = new host.mongoose.Schema(
    {
      _id: String,
      code: String,
      keyHash: { type: String, required: true, unique: true },
      requestHash: { type: String, required: true },
      customer: host.mongoose.Schema.Types.Mixed,
      customerKey: String,
      fulfilledAt: Date,
      feedback: [host.mongoose.Schema.Types.Mixed],
      items: [host.mongoose.Schema.Types.Mixed],
      subtotal: Number,
      deliveryFee: Number,
      grossTotal: Number,
      discount: Number,
      coupon: host.mongoose.Schema.Types.Mixed,
      total: Number,
      status: { type: String, default: "new" },
      history: [host.mongoose.Schema.Types.Mixed],
      notices: [host.mongoose.Schema.Types.Mixed]
    },
    { timestamps: true, versionKey: false }
  );
  schema.index({ status: 1, createdAt: -1 });
  schema.index({ createdAt: -1 });
  schema.index({ fulfilledAt: -1, status: 1 });
  schema.index({ "feedback.at": -1 });
  schema.index({ "notices.state": 1, createdAt: 1 });
  return host.model("Order", schema);
};
