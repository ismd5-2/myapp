const express = require("express");

const Visit = require("../models/Visit");
const Visitor = require("../models/Visitor");
const Session = require("../models/Session");

const authMiddleware = require("../middleware/auth");
const adminMiddleware = require("../middleware/admin");

const router = express.Router();

const TIMEZONE_OFFSET_MS = 7 * 60 * 60 * 1000;


// ========================================
// TODAY START
// ========================================

function getTodayStart() {

  const now = new Date();

  const localNow = new Date(
    now.getTime() + TIMEZONE_OFFSET_MS
  );

  localNow.setUTCHours(0, 0, 0, 0);

  return new Date(
    localNow.getTime() - TIMEZONE_OFFSET_MS
  );
}


// ========================================
// OVERVIEW
// ========================================

router.get(
  "/",
  authMiddleware,
  adminMiddleware,
  async (req, res, next) => {

    try {

      const todayStart = getTodayStart();

      const [
        uniqueVisitors,
        sessions,
        pageViews
      ] = await Promise.all([

        Visitor.countDocuments(),

        Session.countDocuments(),

        Visit.countDocuments()

      ]);


      const [
        todayVisitors,
        todaySessions,
        todayPageViews
      ] = await Promise.all([

        Visit.distinct(
          "visitorId",
          {
            createdAt: {
              $gte: todayStart
            },
            visitorId: {
              $exists: true,
              $ne: null
            }
          }
        ).then(ids => ids.length),

        Session.countDocuments({
          startedAt: {
            $gte: todayStart
          }
        }),

        Visit.countDocuments({
          createdAt: {
            $gte: todayStart
          }
        })

      ]);


      const recentVisitors =
        await Visitor.find()
          .sort({
            lastSeen: -1
          })
          .limit(20)
          .select("-__v");


      const recentPageViews =
        await Visit.find()
          .sort({
            createdAt: -1
          })
          .limit(20)
          .select("-__v");


      return res.apiSuccess({

        stats: {

          uniqueVisitors,

          sessions,

          pageViews,

          today: {

            visitors:
              todayVisitors,

            sessions:
              todaySessions,

            pageViews:
              todayPageViews

          }

        },

        recentVisitors,

        recentPageViews

      });

    } catch (error) {

      next(error);

    }

  }
);


// ========================================
// DAILY ANALYTICS
// ========================================

router.get(
  "/daily",
  authMiddleware,
  adminMiddleware,
  async (req, res, next) => {

    try {

      const days = Math.min(
        Math.max(
          parseInt(
            req.query.days,
            10
          ) || 7,
          1
        ),
        90
      );


      const now = new Date();


      // ========================================
      // CHUYỂN SANG GIỜ VIỆT NAM
      // ========================================

      const localNow = new Date(
        now.getTime() +
        TIMEZONE_OFFSET_MS
      );


      // ========================================
      // 00:00 NGÀY HIỆN TẠI
      // ========================================

      localNow.setUTCHours(
        0,
        0,
        0,
        0
      );


      // ========================================
      // NGÀY BẮT ĐẦU
      // ========================================

      localNow.setUTCDate(
        localNow.getUTCDate() -
        (days - 1)
      );


      // ========================================
      // CHUYỂN NGƯỢC VỀ UTC
      // ========================================

      const startDate = new Date(
        localNow.getTime() -
        TIMEZONE_OFFSET_MS
      );


      // ========================================
      // PAGE VIEWS + ACTIVE VISITORS
      // ========================================

      const pageViewStats =
        await Visit.aggregate([

          {
            $match: {
              createdAt: {
                $gte: startDate
              }
            }
          },

          {
            $group: {

              _id: {
                $dateToString: {
                  format: "%Y-%m-%d",
                  date: "$createdAt",
                  timezone:
                    "Asia/Ho_Chi_Minh"
                }
              },

              pageViews: {
                $sum: 1
              },

              visitorIds: {
                $addToSet:
                  "$visitorId"
              }

            }
          },

          {
            $project: {

              _id: 1,

              pageViews: 1,

              activeVisitors: {
                $size: {
                  $filter: {

                    input:
                      "$visitorIds",

                    as:
                      "visitorId",

                    cond: {
                      $and: [

                        {
                          $ne: [
                            "$$visitorId",
                            null
                          ]
                        },

                        {
                          $ne: [
                            "$$visitorId",
                            ""
                          ]
                        }

                      ]
                    }

                  }
                }
              }

            }
          },

          {
            $sort: {
              _id: 1
            }
          }

        ]);


      // ========================================
      // SESSIONS
      // ========================================

      const sessionStats =
        await Session.aggregate([

          {
            $match: {
              startedAt: {
                $gte: startDate
              }
            }
          },

          {
            $group: {

              _id: {
                $dateToString: {
                  format: "%Y-%m-%d",
                  date: "$startedAt",
                  timezone:
                    "Asia/Ho_Chi_Minh"
                }
              },

              sessions: {
                $sum: 1
              }

            }
          },

          {
            $sort: {
              _id: 1
            }
          }

        ]);


      // ========================================
      // NEW VISITORS
      // ========================================

      const newVisitorStats =
        await Visitor.aggregate([

          {
            $match: {
              firstSeen: {
                $gte: startDate
              }
            }
          },

          {
            $group: {

              _id: {
                $dateToString: {
                  format: "%Y-%m-%d",
                  date: "$firstSeen",
                  timezone:
                    "Asia/Ho_Chi_Minh"
                }
              },

              newVisitors: {
                $sum: 1
              }

            }
          },

          {
            $sort: {
              _id: 1
            }
          }

        ]);


      // ========================================
      // CREATE EMPTY DAYS
      // ========================================

      const result = {};


      for (
        let i = 0;
        i < days;
        i++
      ) {

        const date =
          new Date(localNow);


        date.setUTCDate(
          localNow.getUTCDate() + i
        );


        const key =
          date
            .toISOString()
            .slice(0, 10);


        result[key] = {

          date: key,

          activeVisitors: 0,

          newVisitors: 0,

          sessions: 0,

          pageViews: 0

        };

      }


      // ========================================
      // MERGE PAGE VIEW DATA
      // ========================================

      for (
        const item of pageViewStats
      ) {

        if (result[item._id]) {

          result[item._id].pageViews =
            item.pageViews;

          result[item._id].activeVisitors =
            item.activeVisitors;

        }

      }


      // ========================================
      // MERGE SESSION DATA
      // ========================================

      for (
        const item of sessionStats
      ) {

        if (result[item._id]) {

          result[item._id].sessions =
            item.sessions;

        }

      }


      // ========================================
      // MERGE NEW VISITOR DATA
      // ========================================

      for (
        const item of newVisitorStats
      ) {

        if (result[item._id]) {

          result[item._id].newVisitors =
            item.newVisitors;

        }

      }


      // ========================================
      // RESPONSE
      // ========================================

      return res.apiSuccess({

        days,

        timezone:
          "Asia/Ho_Chi_Minh",

        data:
          Object.values(result)

      });

    } catch (error) {

      next(error);

    }

  }
);


// ========================================
// DEVICE / BROWSER ANALYTICS
// ========================================

router.get(
  "/devices",
  authMiddleware,
  adminMiddleware,
  async (req, res, next) => {

    try {

      const [
        devices,
        browsers,
        operatingSystems
      ] = await Promise.all([

        Visit.aggregate([

          {
            $group: {
              _id: "$device",
              count: {
                $sum: 1
              }
            }
          },

          {
            $sort: {
              count: -1
            }
          }

        ]),

        Visit.aggregate([

          {
            $group: {
              _id: "$browser",
              count: {
                $sum: 1
              }
            }
          },

          {
            $sort: {
              count: -1
            }
          }

        ]),

        Visit.aggregate([

          {
            $group: {
              _id: "$os",
              count: {
                $sum: 1
              }
            }
          },

          {
            $sort: {
              count: -1
            }
          }

        ])

      ]);


      return res.apiSuccess({

        devices,

        browsers,

        operatingSystems

      });

    } catch (error) {

      next(error);

    }

  }
);


// ========================================
// TRAFFIC SOURCES ANALYTICS
// ========================================

router.get(
  "/sources",
  authMiddleware,
  adminMiddleware,
  async (req, res, next) => {

    try {

      const sources =
        await Visit.aggregate([

          {
            $group: {

              _id: "$referer",

              count: {
                $sum: 1
              }

            }
          },

          {
            $sort: {
              count: -1
            }
          }

        ]);


      const result = {

        direct: 0,

        google: 0,

        facebook: 0,

        zalo: 0,

        other: 0

      };


      for (
        const item of sources
      ) {

        const referer =
          (
            item._id || ""
          ).toLowerCase();


        if (!referer) {

          result.direct +=
            item.count;

        }

        else if (
          referer.includes(
            "google."
          )
        ) {

          result.google +=
            item.count;

        }

        else if (
          referer.includes(
            "facebook.com"
          ) ||
          referer.includes(
            "fb.com"
          )
        ) {

          result.facebook +=
            item.count;

        }

        else if (
          referer.includes(
            "zalo.me"
          ) ||
          referer.includes(
            "zaloapp.com"
          )
        ) {

          result.zalo +=
            item.count;

        }

        else {

          result.other +=
            item.count;

        }

      }


      return res.apiSuccess({

        sources: result,

        raw: sources

      });

    } catch (error) {

      next(error);

    }

  }
);


// ========================================
// TOP PAGES ANALYTICS
// ========================================

router.get(
  "/pages",
  authMiddleware,
  adminMiddleware,
  async (req, res, next) => {

    try {

      const limit = Math.min(
        Math.max(
          parseInt(
            req.query.limit,
            10
          ) || 10,
          1
        ),
        100
      );


      const pages =
        await Visit.aggregate([

          {
            $group: {

              _id: "$path",

              pageViews: {
                $sum: 1
              },

              uniqueVisitors: {
                $addToSet:
                  "$visitorId"
              }

            }
          },

          {
            $project: {

              _id: 0,

              path: "$_id",

              pageViews: 1,

              uniqueVisitors: {
                $size: {

                  $filter: {

                    input:
                      "$uniqueVisitors",

                    as:
                      "visitorId",

                    cond: {
                      $and: [

                        {
                          $ne: [
                            "$$visitorId",
                            null
                          ]
                        },

                        {
                          $ne: [
                            "$$visitorId",
                            ""
                          ]
                        }

                      ]
                    }

                  }

                }

              }

            }

          },

          {
            $sort: {
              pageViews: -1
            }
          },

          {
            $limit: limit
          }

        ]);


      return res.apiSuccess({

        limit,

        pages

      });

    } catch (error) {

      next(error);

    }

  }
);


module.exports = router;