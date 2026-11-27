import { Config } from "@remotion/cli/config";

// Bundle-time only (never imported by Next.js or the render route).
// Local renders on a dev box: keep concurrency modest so a 1080x1920 render
// does not OOM the machine when two users render at once.
Config.setConcurrency(2);
Config.setOverwriteOutput(true);
Config.setVideoImageFormat("jpeg");
Config.setChromiumOpenGlRenderer("angle");
