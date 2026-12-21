const PENDING_COURSE_KEY = "amade_pending_enrollment_course";

export const rememberPendingEnrollment = (courseId) => {
  if (typeof window !== "undefined" && courseId) {
    window.sessionStorage.setItem(PENDING_COURSE_KEY, String(courseId));
  }
};

export const getPendingEnrollment = () => (
  typeof window === "undefined" ? "" : window.sessionStorage.getItem(PENDING_COURSE_KEY) || ""
);

export const clearPendingEnrollment = (courseId) => {
  if (typeof window === "undefined") return;
  const pendingCourseId = window.sessionStorage.getItem(PENDING_COURSE_KEY);
  if (pendingCourseId && (!courseId || pendingCourseId === String(courseId))) {
    window.sessionStorage.removeItem(PENDING_COURSE_KEY);
  }
};
