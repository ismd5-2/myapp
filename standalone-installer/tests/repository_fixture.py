"""Keep release fixtures independent of the checkout and the invoking CI job."""
import os

os.environ.update(GITHUB_REPOSITORY="sample-team/widget", GITHUB_REPOSITORY_ID="78102345",
                  GITHUB_REPOSITORY_OWNER_ID="540987")
