import { Router } from "express";
import { predict, propose, validate } from "../controllers/accrualController";

const router = Router();
router.post("/validate", validate);
router.post("/propose", propose);
router.post("/predict", predict);
export default router;
