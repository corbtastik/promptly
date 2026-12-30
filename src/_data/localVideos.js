/*
 * The videos in src/static/videos, for ~/videos in the shell and the
 * /videos/ page. Titles and descriptions come from src/_data/videoMeta.yml
 * when it names the file; otherwise the title is the file name, tidied.
 */
import { listVideos } from "../../lib/videos.js";

export default () => listVideos();
