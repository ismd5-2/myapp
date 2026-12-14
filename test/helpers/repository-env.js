"use strict";

// Simulated pre-App installation. Never use the checkout running these tests.
process.env.UPDATE_GITHUB_REPOSITORY_ID = "78102345";
process.env.UPDATE_GITHUB_REPOSITORY = "sample-team/widget";
process.env.UPDATE_GITHUB_REPOSITORY_OWNER_ID = "540987";
delete process.env.GITHUB_REPOSITORY;
delete process.env.GITHUB_REPOSITORY_OWNER_ID;
delete process.env.GITHUB_REPOSITORY_ID;
delete process.env.GITHUB_REPOSITORY_OWNER;
