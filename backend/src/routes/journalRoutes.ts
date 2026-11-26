import { Router } from "express";
import { approve, create, evidence, journalById, journals, post, reverse } from "../controllers/journalController";

const router = Router();
router.get("/", journals);
router.get("/:id", journalById);
router.post("/", create);
router.patch("/:id/approve", approve);
router.post("/:id/post", post);
router.post("/:id/evidence", evidence);
router.post("/:id/reverse", reverse);
export default router;
