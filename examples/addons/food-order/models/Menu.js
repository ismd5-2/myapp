/** One versioned menu; compare-and-swap prevents two editors overwriting each other. */
module.exports = host =>
  host.model(
    "Menu",
    new host.mongoose.Schema(
      {
        _id: String,
        revision: { type: Number, default: 1 },
        restaurant: host.mongoose.Schema.Types.Mixed,
        categories: [host.mongoose.Schema.Types.Mixed],
        products: [host.mongoose.Schema.Types.Mixed],
        coupons: [host.mongoose.Schema.Types.Mixed],
        toppings: [host.mongoose.Schema.Types.Mixed],
        toppingGroups: [host.mongoose.Schema.Types.Mixed]
      },
      { timestamps: true, versionKey: false }
    )
  );
