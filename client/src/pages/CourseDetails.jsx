import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft, BookOpen, Bookmark, CheckCircle2, ChevronLeft, ChevronRight, Clock3, Layers3, LockKeyhole, Search, Sparkles,
} from "lucide-react";
import { courses as publicCourses } from "../data/courses";
import { useStudentAuth } from "../context/studentAuthContextValue";
import LessonMarkdown, { LessonCodeBlock } from "../components/LessonMarkdown";
import api, { resolveMediaUrl } from "../services/api";
import { clearPendingEnrollment, rememberPendingEnrollment } from "../utils/courseEnrollmentIntent";

const EMPTY_LESSONS = [];

function CourseDetails() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, isLoading: isAuthLoading } = useStudentAuth();
  const staticCourse = useMemo(
    () => publicCourses.find((item) => String(item.id) === String(id)),
    [id],
  );
  const isMongoId = /^[\da-f]{24}$/i.test(id || "");
  const [loadedCourse, setLoadedCourse] = useState(null);
  const [enrollmentResult, setEnrollmentResult] = useState(null);
  const [learningData, setLearningData] = useState(null);
  const [learningRevision, setLearningRevision] = useState(0);
  const [completingLessonId, setCompletingLessonId] = useState(null);
  const [savingPositionId, setSavingPositionId] = useState(null);
  const [learningActionError, setLearningActionError] = useState("");
  const handledEnrollment = useRef(null);
  const currentLoad = loadedCourse?.id === id ? loadedCourse : null;
  const course = isMongoId ? currentLoad?.course || null : staticCourse || null;
  const isDatabaseCourse = isMongoId && Boolean(currentLoad?.course);
  const isLoading = isMongoId && !currentLoad;
  const error = currentLoad?.error || "";
  const currentEnrollmentResult = course?._id && enrollmentResult?.courseId === course._id
    ? enrollmentResult
    : { isEnrolling: false, message: "", error: "" };
  const currentLearning = learningData?.courseId === course?._id
    && learningData?.studentId === user?._id
    && learningData?.revision === learningRevision
    ? learningData
    : null;
  const isLearningLoading = Boolean(isDatabaseCourse && user && !currentLearning);
  const lessons = currentLearning?.lessons || EMPTY_LESSONS;
  const enrollment = currentLearning?.enrollment || null;
  const completedLessonIds = useMemo(
    () => new Set((enrollment?.completedLessons || []).map(String)),
    [enrollment?.completedLessons],
  );
  const lessonGroups = useMemo(() => {
    const groups = new Map();
    lessons.forEach((lesson) => {
      const moduleId = lesson.module ? String(lesson.module) : "uncategorized";
      if (!groups.has(moduleId)) {
        groups.set(moduleId, {
          id: moduleId,
          title: lesson.moduleTitle || "Uncategorized lessons",
          order: lesson.moduleOrder || Number.MAX_SAFE_INTEGER,
          lessons: [],
        });
      }
      groups.get(moduleId).lessons.push(lesson);
    });
    return [...groups.values()].sort((left, right) => left.order - right.order);
  }, [lessons]);
  const requestedLessonId = searchParams.get("lesson");
  const savedLessonId = String(enrollment?.currentLesson?._id || enrollment?.currentLesson || "");
  const activeLesson = lessons.find((lesson) => (
    lesson._id === requestedLessonId && !lesson.isLocked
  )) || lessons.find((lesson) => (
    lesson._id === savedLessonId && !lesson.isLocked
  )) || lessons.find((lesson) => (
    !lesson.isLocked && !completedLessonIds.has(String(lesson._id))
  )) || [...lessons].reverse().find((lesson) => !lesson.isLocked) || null;
  const activeLessonIndex = activeLesson
    ? lessons.findIndex((lesson) => lesson._id === activeLesson._id)
    : -1;
  const previousLesson = activeLessonIndex > 0 ? lessons[activeLessonIndex - 1] : null;
  const nextLesson = activeLessonIndex >= 0 && activeLessonIndex < lessons.length - 1
    ? lessons[activeLessonIndex + 1]
    : null;
  const activeLessonId = activeLesson?._id;

  useEffect(() => {
    if (!requestedLessonId || !activeLessonId) return undefined;
    const timer = window.setTimeout(() => {
      document.getElementById(`lesson-${activeLessonId}`)?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [activeLessonId, requestedLessonId]);

  useEffect(() => {
    let active = true;

    if (isMongoId) {
      api.get(`/courses/${id}`)
        .then(({ data }) => {
          if (active) {
            setLoadedCourse({ id, course: data.data, error: "" });
          }
        })
        .catch((requestError) => {
          if (active) {
            setLoadedCourse({
              id,
              course: null,
              error: requestError.response?.data?.message || "Course details could not be loaded.",
            });
          }
        });
    }

    return () => {
      active = false;
    };
  }, [id, isMongoId]);

  useEffect(() => {
    if (!isDatabaseCourse || !course?._id || !user?._id) return undefined;

    let active = true;
    const loadLearningData = async () => {
      try {
        const { data: statusResponse } = await api.get(
          `/courses/${course._id}/enrollment-status`,
          { authTokenKey: "amade_student_token" },
        );
        const enrollment = statusResponse.data.enrollment;
        if (!enrollment || enrollment.status === "cancelled") {
          if (active) {
            setLearningData({
              courseId: course._id,
              studentId: user._id,
              revision: learningRevision,
              enrollment: null,
              lessons: [],
            });
          }
          return;
        }

        const { data: lessonsResponse } = await api.get(
          `/courses/${course._id}/lessons`,
          { authTokenKey: "amade_student_token" },
        );
        if (active) {
          setLearningData({
            courseId: course._id,
            studentId: user._id,
            revision: learningRevision,
            enrollment,
            lessons: lessonsResponse.data || [],
          });
        }
      } catch (requestError) {
        if (active) {
          setLearningData({
            courseId: course._id,
            studentId: user._id,
            revision: learningRevision,
            enrollment: null,
            lessons: [],
            error: requestError.response?.data?.message || "Course learning materials could not be loaded.",
          });
        }
      }
    };

    loadLearningData();
    return () => {
      active = false;
    };
  }, [course?._id, isDatabaseCourse, learningRevision, user?._id]);

  useEffect(() => {
    if (isAuthLoading || user || !isDatabaseCourse || !course?._id || searchParams.get("enroll") !== "1") {
      return;
    }
    rememberPendingEnrollment(course._id);
    navigate("/student/login", {
      replace: true,
      state: { redirectTo: location.pathname, enrollCourse: course._id },
    });
  }, [course?._id, isAuthLoading, isDatabaseCourse, location.pathname, navigate, searchParams, user]);

  const enroll = useCallback(async () => {
    if (!course?._id || !isDatabaseCourse) return;
    rememberPendingEnrollment(course._id);
    setEnrollmentResult({
      courseId: course._id,
      isEnrolling: true,
      message: "",
      error: "",
    });

    try {
      await api.post("/enrollments", { courseId: course._id }, { authTokenKey: "amade_student_token" });
      setEnrollmentResult({
        courseId: course._id,
        isEnrolling: true,
        message: "You are enrolled. Your course is now available in My Courses.",
        error: "",
      });
      clearPendingEnrollment(course._id);
      setLearningRevision((revision) => revision + 1);
    } catch (requestError) {
      if (requestError.response?.status === 409) {
        setEnrollmentResult({
          courseId: course._id,
          isEnrolling: true,
          message: "You are already enrolled in this course.",
          error: "",
        });
        clearPendingEnrollment(course._id);
      } else {
        setEnrollmentResult({
          courseId: course._id,
          isEnrolling: true,
          message: "",
          error: requestError.response?.data?.message || "Enrollment could not be completed. Please try again.",
        });
        if (requestError.response?.status !== 401) clearPendingEnrollment(course._id);
      }
    } finally {
      setEnrollmentResult((current) => current?.courseId === course._id
        ? { ...current, isEnrolling: false }
        : current);
      if (searchParams.has("enroll")) {
        setSearchParams((current) => {
          current.delete("enroll");
          return current;
        }, { replace: true });
      }
    }
  }, [course, isDatabaseCourse, searchParams, setSearchParams]);

  useEffect(() => {
    const shouldEnroll = user && course && isDatabaseCourse && searchParams.get("enroll") === "1";
    if (!shouldEnroll) {
      handledEnrollment.current = null;
      return;
    }
    if (handledEnrollment.current !== id) {
      handledEnrollment.current = id;
      enroll();
    }
  }, [user, course, id, isDatabaseCourse, searchParams, enroll]);

  const handleEnrollClick = () => {
    if (currentLearning?.enrollment) {
      const lessonId = String(
        currentLearning.enrollment.currentLesson?._id
          || currentLearning.enrollment.currentLesson
          || activeLesson?._id
          || "",
      );
      navigate(`/academy/${course._id}${lessonId ? `?lesson=${lessonId}#lesson-${lessonId}` : ""}`);
      return;
    }
    if (!user) {
      rememberPendingEnrollment(course._id);
      navigate("/student/login", {
        state: { redirectTo: location.pathname, enrollCourse: course._id },
      });
      return;
    }
    enroll();
  };

  const handleLessonComplete = async (lessonId) => {
    if (!currentLearning?.enrollment || !course?._id) return;
    setCompletingLessonId(lessonId);
    setLearningActionError("");

    try {
      const { data } = await api.put(
        `/students/lessons/${lessonId}/complete`,
        {},
        { authTokenKey: "amade_student_token" },
      );
      setLearningData((current) => current?.courseId === course._id
        && current?.studentId === user?._id
        && current?.revision === learningRevision
        ? { ...current, enrollment: data.data }
        : current);
      setLearningRevision((revision) => revision + 1);
    } catch (requestError) {
      setLearningActionError(requestError.response?.data?.message || "Lesson progress could not be saved. Please try again.");
    } finally {
      setCompletingLessonId(null);
    }
  };

  const handleSetCurrentLesson = async (lesson) => {
    if (!enrollment?._id || lesson.isLocked || savingPositionId) return;
    setLearningActionError("");
    setSavingPositionId(lesson._id);
    try {
      await api.put(
        `/enrollments/${enrollment._id}/progress`,
        { currentLesson: lesson._id },
        { authTokenKey: "amade_student_token" },
      );
      setSearchParams((current) => {
        current.delete("enroll");
        current.set("lesson", lesson._id);
        return current;
      }, { replace: true });
      setLearningRevision((revision) => revision + 1);
    } catch (requestError) {
      setLearningActionError(requestError.response?.data?.message || "Your learning position could not be saved.");
    } finally {
      setSavingPositionId(null);
    }
  };

  if (isLoading) {
    return <section className="mx-auto max-w-4xl px-4 py-24 text-center text-slate-600 dark:text-slate-300">Loading course details...</section>;
  }

  if (!course) {
    return (
      <section className="mx-auto max-w-4xl px-4 py-24 sm:px-6 lg:px-8">
        <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-950">
          <p className="text-sm font-bold uppercase tracking-[0.18em] text-green-500">{error ? "Unavailable" : "404"}</p>
          <h1 className="mt-4 text-4xl font-black text-slate-950 dark:text-white">{error ? "Course could not be loaded" : "Course not found"}</h1>
          <p role={error ? "alert" : undefined} className="mt-4 text-slate-600 dark:text-slate-400">{error || "This opportunity is not available right now."}</p>
          <Link to="/academy" className="mt-8 inline-flex items-center gap-2 rounded-xl bg-green-500 px-5 py-3 font-bold text-slate-950">
            <ArrowLeft size={16} />
            Back to Academy
          </Link>
        </div>
      </section>
    );
  }

  const outcomes = course.learningObjectives || course.outcomes || [];
  const prerequisites = course.prerequisites || [];
  const technologies = course.technologies || [];
  const isPublished = course.status === "published" && course.isPublished !== false;
  const isEnrollmentOpen = isDatabaseCourse && isPublished;
  const isInformationOnly = !isDatabaseCourse && isPublished;
  const isEnrolled = Boolean(currentLearning?.enrollment);

  return (
    <section className="py-16 sm:py-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <Link to="/academy" className="inline-flex items-center gap-2 text-sm font-semibold text-blue-600 dark:text-blue-400">
          <ArrowLeft size={16} />
          Back to Academy
        </Link>

        <div className="mt-8 overflow-hidden rounded-4xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950">
          {course.thumbnail && <img src={resolveMediaUrl(course.thumbnail)} alt="" className="h-64 w-full object-cover sm:h-96" />}
          <div className="p-6 sm:p-8 lg:p-10">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-bold uppercase tracking-[0.18em] text-green-600 dark:text-green-400">{course.category}</p>
                <h1 className="mt-2 text-3xl font-black text-slate-950 dark:text-white sm:text-4xl">{course.title}</h1>
              </div>
              <span className={`inline-flex w-fit rounded-full px-3 py-1.5 text-xs font-bold uppercase tracking-[0.12em] ${isEnrollmentOpen ? "bg-green-500 text-slate-950" : "bg-amber-400/10 text-amber-700 dark:text-amber-300"}`}>
                {isEnrollmentOpen ? "Open for enrollment" : isInformationOnly ? "Information only" : "Coming Soon"}
              </span>
            </div>

            <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              <CourseFact icon={Clock3} label="Duration" value={course.duration || "Not specified"} />
              <CourseFact icon={BookOpen} label="Level" value={course.level || "Not specified"} />
              <CourseFact icon={Layers3} label="Tools" value={technologies.join(", ") || "Not specified"} />
              <CourseFact icon={Sparkles} label="Price" value={course.price ? `$${course.price}` : "Free"} />
            </div>

            {course.instructor?.name && <p className="mt-5 text-sm text-slate-600 dark:text-slate-300">Instructor: <span className="font-semibold">{course.instructor.name}</span></p>}

            <div className="mt-8 grid gap-8 lg:grid-cols-[1.2fr_0.8fr]">
              <div>
                <h2 className="text-xl font-black text-slate-950 dark:text-white">Course overview</h2>
                <p className="mt-3 leading-8 text-slate-600 dark:text-slate-400">{course.description}</p>
                <div className="mt-6 rounded-2xl border border-green-200 bg-green-50 p-5 text-sm leading-7 text-slate-700 dark:border-green-900/60 dark:bg-green-500/5 dark:text-slate-300">
                  <div className="flex items-center gap-2 font-bold text-green-700 dark:text-green-400"><Sparkles size={16} /> Why this matters</div>
                  <p className="mt-2">AMADE Academy helps learners build practical skills that can be applied in work, entrepreneurship, and digital career growth.</p>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 dark:border-slate-800 dark:bg-slate-900/50">
                <h3 className="text-lg font-black text-slate-950 dark:text-white">Learning objectives</h3>
                {outcomes.length ? (
                  <ul className="mt-4 space-y-3 text-sm leading-7 text-slate-600 dark:text-slate-400">
                    {outcomes.map((outcome) => <li key={outcome} className="flex gap-2"><span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-green-500" /><span>{outcome}</span></li>)}
                  </ul>
                ) : (
                  <p className="mt-4 text-sm text-slate-600 dark:text-slate-400">Learning objectives will be added soon.</p>
                )}
              </div>
            </div>

            {prerequisites.length > 0 && (
              <section className="mt-8 rounded-2xl border border-slate-200 p-5 dark:border-slate-800">
                <h2 className="text-lg font-black text-slate-950 dark:text-white">Prerequisites</h2>
                <ul className="mt-3 grid gap-2 text-sm text-slate-600 dark:text-slate-400 sm:grid-cols-2">
                  {prerequisites.map((prerequisite) => <li key={prerequisite} className="flex gap-2"><span className="text-green-600">•</span><span>{prerequisite}</span></li>)}
                </ul>
              </section>
            )}

            {course.isCurriculumPublic && course.curriculumPreview?.length > 0 && (
              <section className="mt-8 rounded-2xl border border-slate-200 p-5 dark:border-slate-800">
                <h2 className="text-xl font-black text-slate-950 dark:text-white">Course curriculum preview</h2>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">Preview the published course outline. Lesson materials are available to enrolled students.</p>
                <div className="mt-5 grid gap-4 md:grid-cols-2">
                  {course.curriculumPreview.map((module) => (
                    <article key={module._id || module.title} className="rounded-xl bg-slate-50 p-4 dark:bg-slate-900/70">
                      <h3 className="font-bold text-slate-950 dark:text-white">{module.title}</h3>
                      {module.description && <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{module.description}</p>}
                      <ul className="mt-3 space-y-2">
                        {module.lessons.map((lesson) => (
                          <li key={lesson._id} className="border-t border-slate-200 pt-2 text-sm dark:border-slate-800">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">{lesson.title}</span>
                            {lesson.estimatedMinutes && <span className="ml-2 text-xs text-slate-500">{lesson.estimatedMinutes} min</span>}
                            {lesson.description && <p className="mt-1 text-slate-600 dark:text-slate-400">{lesson.description}</p>}
                          </li>
                        ))}
                      </ul>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {currentEnrollmentResult.error && <p role="alert" className="mt-6 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200">{currentEnrollmentResult.error}</p>}
            {currentEnrollmentResult.message && (
              <p role="status" className="mt-6 rounded-xl bg-green-50 px-4 py-3 text-sm text-green-800 dark:bg-green-950/40 dark:text-green-200">
                {currentEnrollmentResult.message}{" "}
                {user && <Link to="/student/courses" className="font-bold underline">Open My Courses</Link>}
              </p>
            )}
            {isEnrollmentOpen && (
              <button onClick={handleEnrollClick} disabled={currentEnrollmentResult.isEnrolling || (user && isLearningLoading)} className="mt-8 rounded-xl bg-green-500 px-6 py-3 font-bold text-slate-950 transition hover:bg-green-400 disabled:cursor-not-allowed disabled:opacity-60">
                {currentEnrollmentResult.isEnrolling
                  ? "Enrolling..."
                  : user && isLearningLoading
                    ? "Checking enrollment..."
                    : isEnrolled
                      ? "Continue Learning"
                      : "Enroll Now"}
              </button>
            )}
            {isInformationOnly && (
              <p className="mt-8 text-sm text-slate-500">This course information is for reference only. Enrollment is not available through the student portal.</p>
            )}

            {isDatabaseCourse && user && (
              <section className="mt-10 border-t border-slate-200 pt-8 dark:border-slate-800">
                <h2 className="text-2xl font-black text-slate-950 dark:text-white">Your course lessons</h2>
                {isLearningLoading || !currentLearning ? (
                  <p className="mt-4 text-sm text-slate-600 dark:text-slate-300">Checking your course access...</p>
                ) : currentLearning.error ? (
                  <p role="alert" className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200">{currentLearning.error}</p>
                ) : !currentLearning.enrollment ? (
                  <p className="mt-4 text-sm text-slate-600 dark:text-slate-300">Enroll in this course to access lessons and track your learning progress.</p>
                ) : (
                  <>
                    {learningActionError && <p role="alert" className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200">{learningActionError}</p>}
                    {currentLearning.lessons.length ? (
                      <StudentLearningWorkspace
                        courseTitle={course.title}
                        enrollment={currentLearning.enrollment}
                        lessons={currentLearning.lessons}
                        lessonGroups={lessonGroups}
                        activeLesson={activeLesson}
                        activeLessonIndex={activeLessonIndex}
                        previousLesson={previousLesson}
                        nextLesson={nextLesson}
                        completedLessonIds={completedLessonIds}
                        savingPositionId={savingPositionId}
                        completingLessonId={completingLessonId}
                        onSelectLesson={handleSetCurrentLesson}
                        onCompleteLesson={handleLessonComplete}
                        onPersonalDataUpdated={(lessonId, updates) => {
                          const { lastActivityAt, ...lessonUpdates } = updates;
                          setLearningData((current) => current?.courseId === course._id
                            && current?.studentId === user?._id
                            && current?.revision === learningRevision
                            ? {
                                ...current,
                                enrollment: { ...current.enrollment, lastActivityAt },
                                lessons: current.lessons.map((lesson) => (
                                  lesson._id === lessonId ? { ...lesson, ...lessonUpdates } : lesson
                                )),
                              }
                            : current);
                        }}
                        onQuizPassed={() => setLearningRevision((revision) => revision + 1)}
                      />
                    ) : (
                      <p className="mt-5 rounded-xl border border-slate-200 p-4 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-300">No published lessons are available yet.</p>
                    )}
                  </>
                )}
              </section>
            )}
            {isDatabaseCourse && user && currentLearning?.enrollment && (
              <CourseFinalProject courseId={course._id} />
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function StudentLearningWorkspace({
  courseTitle,
  enrollment,
  lessons,
  lessonGroups,
  activeLesson,
  activeLessonIndex,
  previousLesson,
  nextLesson,
  completedLessonIds,
  savingPositionId,
  completingLessonId,
  onSelectLesson,
  onCompleteLesson,
  onPersonalDataUpdated,
  onQuizPassed,
}) {
  const progress = Math.min(100, Math.max(0, enrollment.progress || 0));
  const [lessonSearch, setLessonSearch] = useState("");
  const filteredLessonGroups = useMemo(() => {
    const searchTerm = lessonSearch.trim().toLowerCase();
    return lessonGroups
      .map((group) => ({
        ...group,
        lessons: group.lessons.filter((lesson) => (
          !searchTerm
          || `${lesson.title} ${lesson.description || ""} ${group.title}`.toLowerCase().includes(searchTerm)
        )),
      }))
      .filter((group) => group.lessons.length > 0);
  }, [lessonGroups, lessonSearch]);

  return (
    <div className="mt-5 grid min-w-0 gap-5 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <details open className="min-w-0 rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950">
        <summary className="cursor-pointer rounded-t-2xl bg-slate-100 px-4 py-4 font-bold text-slate-950 dark:bg-slate-900 dark:text-white">
          Course contents
          <span className="mt-1 block text-xs font-normal text-slate-500">{progress}% complete · {lessons.length} lessons</span>
        </summary>
        <div className="max-h-[70vh] space-y-2 overflow-y-auto p-3">
          <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-slate-500 dark:border-slate-800">
            <Search aria-hidden="true" size={16} />
            <span className="sr-only">Search lessons</span>
            <input
              type="search"
              value={lessonSearch}
              onChange={(event) => setLessonSearch(event.target.value)}
              placeholder="Search lessons"
              className="min-w-0 flex-1 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400 dark:text-white"
            />
          </label>
          {filteredLessonGroups.map((group) => {
            const requiredLessons = group.lessons.filter((lesson) => lesson.isRequired !== false);
            const groupCompletedCount = requiredLessons.filter((lesson) => completedLessonIds.has(String(lesson._id))).length;
            return (
              <details key={group.id} open={group.lessons.some((lesson) => lesson._id === activeLesson?._id)} className="rounded-xl border border-slate-200 dark:border-slate-800">
                <summary className="cursor-pointer px-3 py-3 text-sm font-bold text-slate-800 dark:text-slate-200">
                  {group.title}
                  <span className="ml-2 text-xs font-normal text-slate-500">{requiredLessons.length ? `${groupCompletedCount}/${requiredLessons.length} required` : "Optional lessons"}</span>
                </summary>
                <ol className="space-y-1 px-2 pb-2">
                  {group.lessons.map((lesson) => {
                    const isCompleted = completedLessonIds.has(String(lesson._id));
                    const isCurrent = lesson._id === activeLesson?._id;
                    const isLocked = lesson.isLocked === true;
                    return (
                      <li key={lesson._id}>
                        <button
                          type="button"
                          onClick={() => onSelectLesson(lesson)}
                          disabled={isLocked || savingPositionId !== null}
                          aria-current={isCurrent ? "step" : undefined}
                          className={`flex w-full min-w-0 items-start gap-2 rounded-lg px-2.5 py-2 text-left text-sm disabled:cursor-not-allowed disabled:opacity-60 ${
                            isCurrent
                              ? "bg-green-100 font-bold text-green-950 dark:bg-green-950/60 dark:text-green-200"
                              : "text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-900"
                          }`}
                        >
                          {isLocked ? (
                            <LockKeyhole aria-hidden="true" size={15} className="mt-0.5 shrink-0" />
                          ) : isCompleted ? (
                            <CheckCircle2 aria-hidden="true" size={15} className="mt-0.5 shrink-0 text-green-600" />
                          ) : (
                            <span aria-hidden="true" className="mt-1.5 size-2 shrink-0 rounded-full bg-slate-400" />
                          )}
                          <span className="min-w-0 flex-1 break-words">{lesson.title}</span>
                          {lesson.isBookmarked && <Bookmark aria-hidden="true" size={14} className="shrink-0 text-amber-600 dark:text-amber-400" />}
                          <span className={`shrink-0 text-[10px] font-semibold uppercase ${isLocked ? "text-slate-500" : isCompleted ? "text-green-700 dark:text-green-400" : "text-slate-500"}`}>
                            {isLocked ? "Locked" : isCompleted ? "Completed" : isCurrent ? "Current" : "Available"}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </details>
            );
          })}
          {!filteredLessonGroups.length && <p role="status" className="rounded-lg px-2 py-3 text-sm text-slate-500">No lessons match “{lessonSearch}”.</p>}
        </div>
      </details>

      <article id={activeLesson ? `lesson-${activeLesson._id}` : undefined} className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950 sm:p-6">
        {activeLesson ? (
          <>
            <header className="border-b border-slate-200 pb-5 dark:border-slate-800">
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-green-700 dark:text-green-400">{courseTitle}</p>
              <p className="mt-2 text-sm text-slate-500">{activeLesson.moduleTitle || "Course lessons"} · Lesson {activeLessonIndex + 1} of {lessons.length}</p>
              <h3 className="mt-2 break-words text-2xl font-black text-slate-950 dark:text-white sm:text-3xl">{activeLesson.title}</h3>
              {activeLesson.estimatedMinutes && <p className="mt-2 text-sm text-slate-500">{activeLesson.estimatedMinutes} min study time</p>}
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <span className={`rounded-full px-3 py-1 text-xs font-bold ${completedLessonIds.has(String(activeLesson._id)) ? "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300" : "bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-300"}`}>
                  {completedLessonIds.has(String(activeLesson._id)) ? "Completed" : "Current lesson"}
                </span>
                <span className="text-xs text-slate-500">Course progress: {progress}%</span>
              </div>
              <div
                role="progressbar"
                aria-label={`${courseTitle} completion`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress}
                className="mt-3 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
              >
                <div className="h-full rounded-full bg-green-500 transition-[width]" style={{ width: `${progress}%` }} />
              </div>
              <LessonPersonalTools
                key={`${activeLesson._id}-personal-tools`}
                lessonId={activeLesson._id}
                isBookmarked={activeLesson.isBookmarked}
                personalNote={activeLesson.personalNote}
                onUpdated={onPersonalDataUpdated}
              />
            </header>

            <div className="mt-5 min-w-0 space-y-4">
              {activeLesson.description && <LessonTextSection title="Lesson overview" content={activeLesson.description} />}
              {activeLesson.introduction && <LessonTextSection title="Introduction" content={activeLesson.introduction} />}
              {activeLesson.learningObjectives?.length > 0 && (
                <section lang="en" className="rounded-xl bg-slate-50 p-4 dark:bg-slate-900/70">
                  <h4 className="font-bold text-slate-950 dark:text-white">Learning objectives</h4>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-7 text-slate-700 dark:text-slate-300">
                    {activeLesson.learningObjectives.map((objective, index) => <li key={`${activeLesson._id}-objective-${index}`}>{objective}</li>)}
                  </ul>
                </section>
              )}
              {(activeLesson.englishContent || activeLesson.content) && (
                <LessonTextSection title="Detailed explanation (English)" content={activeLesson.englishContent || activeLesson.content} />
              )}
              {activeLesson.stepByStep && <LessonTextSection title="Step-by-step teaching" content={activeLesson.stepByStep} />}
              {activeLesson.practicalExamples && <LessonTextSection title="Practical examples" content={activeLesson.practicalExamples} />}
              {activeLesson.codeExamples && (
                <section className="min-w-0 rounded-xl bg-slate-950 p-4">
                  <h4 className="mb-3 font-bold text-slate-100">Code example</h4>
                  <LessonCodeBlock code={activeLesson.codeExamples} language={activeLesson.codeLanguage} />
                </section>
              )}
              {activeLesson.codeLineExplanations && <LessonTextSection title="Important code lines explained" content={activeLesson.codeLineExplanations} />}
              {activeLesson.expectedOutput && (
                <section className="min-w-0 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
                  <h4 className="font-bold text-slate-950 dark:text-white">Expected output</h4>
                  <div className="mt-2 break-words text-sm"><LessonMarkdown content={activeLesson.expectedOutput} /></div>
                </section>
              )}
              {activeLesson.commonMistakes && <LessonTextSection title="Common mistakes" content={activeLesson.commonMistakes} />}
              {activeLesson.importantPoints && <LessonTextSection title="Important points" content={activeLesson.importantPoints} />}
              {activeLesson.exercises && <LessonTextSection title="Practice exercise" content={activeLesson.exercises} />}
              {activeLesson.quiz && (
                <LessonQuiz
                  key={activeLesson._id}
                  lessonId={activeLesson._id}
                  quiz={activeLesson.quiz}
                  lastAttempt={activeLesson.lastQuizAttempt}
                  attemptsUsed={activeLesson.quizAttemptsUsed || 0}
                  onPassed={onQuizPassed}
                />
              )}
              {activeLesson.videoUrl && <a href={activeLesson.videoUrl} target="_blank" rel="noreferrer" className="inline-flex text-sm font-semibold text-blue-700 underline dark:text-blue-400">Open lesson video</a>}
              {activeLesson.resources?.length > 0 && (
                <ul className="flex flex-wrap gap-3">
                  {activeLesson.resources.map((resource, index) => (
                    <li key={`${activeLesson._id}-resource-${index}`}>
                      <a href={resource} target="_blank" rel="noreferrer" className="text-sm font-semibold text-blue-700 underline dark:text-blue-400">Resource {index + 1}</a>
                    </li>
                  ))}
                </ul>
              )}
              {activeLesson.pdfUrl && <LessonPdf url={activeLesson.pdfUrl} />}
              {activeLesson.oromoSummary && (
                <section lang="om" className="rounded-xl border border-green-200 bg-green-50 p-4 dark:border-green-900 dark:bg-green-950/30">
                  <h4 className="font-bold text-green-900 dark:text-green-200">Cuunfaa Barnootaa — Afaan Oromoo</h4>
                  <div className="mt-2 text-sm text-green-900 dark:text-green-100"><LessonMarkdown content={activeLesson.oromoSummary} /></div>
                </section>
              )}
            </div>

            <div className="mt-6 flex flex-col gap-3 border-t border-slate-200 pt-5 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                onClick={() => onSelectLesson(previousLesson)}
                disabled={!previousLesson || previousLesson.isLocked || savingPositionId !== null}
                className="inline-flex min-w-0 items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-700 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:text-slate-200"
              >
                <ChevronLeft aria-hidden="true" size={16} />
                <span className="truncate">{previousLesson ? `Previous: ${previousLesson.title}` : "Previous lesson"}</span>
              </button>
              <button
                type="button"
                onClick={() => onCompleteLesson(activeLesson._id)}
                disabled={
                  completedLessonIds.has(String(activeLesson._id))
                  || completingLessonId !== null
                  || savingPositionId !== null
                  || Boolean(activeLesson.quiz && !activeLesson.lastQuizAttempt?.passed)
                }
                className="rounded-xl bg-green-500 px-4 py-2.5 text-sm font-bold text-slate-950 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {completedLessonIds.has(String(activeLesson._id))
                  ? "Lesson completed"
                  : completingLessonId === activeLesson._id
                    ? "Saving progress..."
                    : activeLesson.quiz && !activeLesson.lastQuizAttempt?.passed
                      ? "Pass the quiz to complete"
                      : "Mark lesson complete"}
              </button>
              <button
                type="button"
                onClick={() => onSelectLesson(nextLesson)}
                disabled={!nextLesson || nextLesson.isLocked || savingPositionId !== null}
                className="inline-flex min-w-0 items-center justify-center gap-2 rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50 dark:bg-green-500 dark:text-slate-950"
              >
                <span className="truncate">{nextLesson ? `Next: ${nextLesson.title}` : "Next lesson"}</span>
                <ChevronRight aria-hidden="true" size={16} />
              </button>
            </div>
          </>
        ) : (
          <p className="rounded-xl border border-slate-200 p-5 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-300">
            No published lessons are currently available to continue. Contact the course administrator if this seems incorrect.
          </p>
        )}
      </article>
    </div>
  );
}

function LessonTextSection({ title, content }) {
  if (!content) return null;
  return (
    <section lang="en" className="min-w-0 rounded-xl bg-slate-50 p-4 dark:bg-slate-900/70">
      <h4 className="font-bold text-slate-950 dark:text-white">{title}</h4>
      <div className="mt-2 break-words text-sm"><LessonMarkdown content={content} /></div>
    </section>
  );
}

function CourseFinalProject({ courseId }) {
  const [projectData, setProjectData] = useState(null);
  const [summary, setSummary] = useState("");
  const [repositoryUrl, setRepositoryUrl] = useState("");
  const [demoUrl, setDemoUrl] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const response = await api.get(`/final-projects/courses/${courseId}`, { authTokenKey: "amade_student_token" });
        if (!active) return;
        const data = response.data.data;
        setProjectData(data);
        setSummary(data.submission?.summary || "");
        setRepositoryUrl(data.submission?.repositoryUrl || "");
        setDemoUrl(data.submission?.demoUrl || "");
      } catch (requestError) {
        if (active) setError(requestError.response?.data?.message || "Final project could not be loaded.");
      } finally {
        if (active) setIsLoading(false);
      }
    }, 0);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [courseId]);

  const submitProject = async (event) => {
    event.preventDefault();
    if (!repositoryUrl.trim() && !demoUrl.trim()) {
      setError("Add a repository or live demo link before submitting.");
      return;
    }

    setIsSubmitting(true);
    setError("");
    setNotice("");
    try {
      const response = await api.put(`/final-projects/courses/${courseId}`, {
        summary,
        repositoryUrl,
        demoUrl,
      }, { authTokenKey: "amade_student_token" });
      setProjectData((current) => ({ ...current, submission: response.data.data }));
      setNotice("Your final project was submitted.");
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Final project submission failed.");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isLoading) return <p role="status" className="mt-8 text-sm text-slate-500">Loading final project...</p>;
  if (error && !projectData) return <p role="alert" className="mt-8 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200">{error}</p>;
  if (!projectData?.finalProject) return null;

  const submission = projectData.submission;

  return (
    <section className="mt-8 rounded-2xl border border-slate-200 bg-slate-50 p-5 dark:border-slate-800 dark:bg-slate-900/50">
      <p className="text-xs font-bold uppercase tracking-[0.16em] text-green-700 dark:text-green-400">Optional capstone</p>
      <h2 className="mt-1 text-xl font-black">{projectData.finalProject.title}</h2>
      {projectData.finalProject.instructions && <p className="mt-3 whitespace-pre-wrap text-sm leading-7 text-slate-600 dark:text-slate-300">{projectData.finalProject.instructions}</p>}
      {projectData.finalProject.requirements?.length > 0 && (
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-slate-600 dark:text-slate-300">
          {projectData.finalProject.requirements.map((requirement, index) => <li key={`project-requirement-${index}`}>{requirement}</li>)}
        </ul>
      )}
      {submission && (
        <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4 text-sm dark:border-slate-700 dark:bg-slate-950">
          <p className="font-bold">Review status: <span className="capitalize">{submission.status.replace("_", " ")}</span></p>
          {submission.feedback && <p className="mt-2 whitespace-pre-wrap text-slate-600 dark:text-slate-300">Instructor feedback: {submission.feedback}</p>}
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
      {notice && <p role="status" className="mt-3 text-sm font-semibold text-green-700 dark:text-green-300">{notice}</p>}
      <form onSubmit={submitProject} className="mt-4 grid gap-3">
        <label className="text-sm font-semibold">Project summary<textarea required minLength={1} maxLength={5000} rows={5} value={summary} onChange={(event) => setSummary(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal dark:border-slate-700 dark:bg-slate-950" /></label>
        <label className="text-sm font-semibold">Repository URL (HTTPS)<input type="url" maxLength={2000} value={repositoryUrl} onChange={(event) => setRepositoryUrl(event.target.value)} placeholder="https://github.com/..." className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal dark:border-slate-700 dark:bg-slate-950" /></label>
        <label className="text-sm font-semibold">Live demo URL (HTTPS)<input type="url" maxLength={2000} value={demoUrl} onChange={(event) => setDemoUrl(event.target.value)} placeholder="https://..." className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal dark:border-slate-700 dark:bg-slate-950" /></label>
        <button type="submit" disabled={isSubmitting} className="w-fit rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60 dark:bg-green-500 dark:text-slate-950">
          {isSubmitting ? "Submitting..." : submission ? "Update submission" : "Submit final project"}
        </button>
      </form>
    </section>
  );
}

function LessonPdf({ url }) {
  const [pdfState, setPdfState] = useState({ url: "", objectUrl: "", error: "" });
  const currentPdfState = pdfState.url === url ? pdfState : { objectUrl: "", error: "" };

  useEffect(() => {
    let active = true;
    let currentObjectUrl = "";

    api.get(url, { responseType: "blob", authTokenKey: "amade_student_token" })
      .then(({ data }) => {
        if (!active) return;
        currentObjectUrl = URL.createObjectURL(data);
        setPdfState({ url, objectUrl: currentObjectUrl, error: "" });
      })
      .catch((requestError) => {
        if (active) {
          setPdfState({
            url,
            objectUrl: "",
            error: requestError.response?.data?.message || "PDF material could not be loaded.",
          });
        }
      });

    return () => {
      active = false;
      if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
    };
  }, [url]);

  if (currentPdfState.error) return <p role="alert" className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200">{currentPdfState.error}</p>;
  if (!currentPdfState.objectUrl) return <p className="mt-4 text-sm text-slate-500">Loading secure PDF material...</p>;

  return (
    <section className="mt-5">
      <h4 className="mb-2 font-bold">Lesson PDF</h4>
      <iframe src={`${currentPdfState.objectUrl}#toolbar=0`} title="Lesson PDF material" className="h-[32rem] w-full rounded-xl border border-slate-200 dark:border-slate-700" />
      <p className="mt-2 text-xs text-slate-500">The viewer hides ordinary toolbar controls where supported, but cannot prevent downloads, screenshots, screen recording, or copying.</p>
    </section>
  );
}

function LessonPersonalTools({ lessonId, isBookmarked = false, personalNote = "", onUpdated }) {
  const [bookmarked, setBookmarked] = useState(isBookmarked);
  const [note, setNote] = useState(personalNote);
  const [isSaving, setIsSaving] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const saveBookmark = async () => {
    setIsSaving("bookmark");
    setError("");
    setNotice("");
    try {
      const { data } = await api.put(
        `/students/lessons/${lessonId}/bookmark`,
        { isBookmarked: !bookmarked },
        { authTokenKey: "amade_student_token" },
      );
      setBookmarked(data.data.isBookmarked);
      setNotice(data.data.isBookmarked ? "Lesson bookmarked." : "Bookmark removed.");
      onUpdated(lessonId, { isBookmarked: data.data.isBookmarked, lastActivityAt: data.data.lastActivityAt });
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Bookmark could not be updated.");
    } finally {
      setIsSaving("");
    }
  };

  const saveNote = async (event) => {
    event.preventDefault();
    setIsSaving("note");
    setError("");
    setNotice("");
    try {
      const { data } = await api.put(
        `/students/lessons/${lessonId}/note`,
        { note },
        { authTokenKey: "amade_student_token" },
      );
      setNote(data.data.note);
      setNotice(data.data.note ? "Personal note saved." : "Personal note cleared.");
      onUpdated(lessonId, { personalNote: data.data.note, lastActivityAt: data.data.lastActivityAt });
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Personal note could not be saved.");
    } finally {
      setIsSaving("");
    }
  };

  return (
    <section className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/70">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="font-bold text-slate-950 dark:text-white">Personal learning tools</h4>
          <p className="mt-1 text-xs text-slate-500">Bookmarks and notes are private to your student account.</p>
        </div>
        <button
          type="button"
          onClick={saveBookmark}
          disabled={Boolean(isSaving)}
          aria-pressed={bookmarked}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-60 dark:border-slate-700"
        >
          <Bookmark aria-hidden="true" size={16} fill={bookmarked ? "currentColor" : "none"} />
          {isSaving === "bookmark" ? "Saving..." : bookmarked ? "Bookmarked" : "Bookmark lesson"}
        </button>
      </div>
      <form onSubmit={saveNote} className="mt-4">
        <label htmlFor={`personal-note-${lessonId}`} className="text-sm font-semibold">Private lesson note</label>
        <textarea
          id={`personal-note-${lessonId}`}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          disabled={Boolean(isSaving)}
          maxLength={5000}
          rows={4}
          placeholder="Write a note only you can see..."
          className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal dark:border-slate-700 dark:bg-slate-950"
        />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-slate-500">{note.length}/5000 characters · Save an empty note to clear it.</span>
          <button
            type="submit"
            disabled={Boolean(isSaving)}
            className="rounded-lg bg-slate-950 px-3 py-2 text-sm font-bold text-white disabled:opacity-60 dark:bg-green-500 dark:text-slate-950"
          >
            {isSaving === "note" ? "Saving..." : "Save note"}
          </button>
        </div>
      </form>
      {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
      {notice && <p role="status" className="mt-3 text-sm text-green-700 dark:text-green-300">{notice}</p>}
    </section>
  );
}

function LessonQuiz({ lessonId, quiz, lastAttempt, attemptsUsed, onPassed }) {
  const [answers, setAnswers] = useState({});
  const [result, setResult] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const currentAttemptsUsed = result?.attemptsUsed ?? attemptsUsed;
  const attemptsRemaining = quiz.maxAttempts > 0
    ? Math.max(0, quiz.maxAttempts - currentAttemptsUsed)
    : null;
  const alreadyPassed = Boolean(result?.passed || lastAttempt?.passed);
  const isAttemptLimitReached = attemptsRemaining === 0;
  const isQuizUnavailable = alreadyPassed || isAttemptLimitReached;

  const submit = async (event) => {
    event.preventDefault();
    const complete = quiz.questions.every((question) => answers[question._id] !== undefined);
    if (!complete) {
      setError("Answer every question before submitting.");
      return;
    }

    setIsSubmitting(true);
    setError("");
    try {
      const { data } = await api.post(
        `/quizzes/${lessonId}/submit`,
        { answers: quiz.questions.map((question) => ({ questionId: question._id, selectedIndex: answers[question._id] })) },
        { authTokenKey: "amade_student_token" },
      );
      setResult(data.data);
      if (data.data.passed) onPassed();
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Quiz submission failed. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!quiz.questions?.length) return null;

  return (
    <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-950">
      <h4 className="text-lg font-extrabold">{quiz.title || "Lesson quiz"}</h4>
      {quiz.instructions && <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{quiz.instructions}</p>}
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200">{error}</p>}
      {result && (
        <p role="status" className={`mt-3 rounded-lg px-3 py-2 text-sm font-semibold ${result.passed ? "bg-green-50 text-green-800 dark:bg-green-950/40 dark:text-green-200" : "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"}`}>
          {result.passed ? "Quiz passed" : "Not passed yet"} — {result.points}/{result.maxScore} ({result.score}%, pass mark: {result.passScore}%)
        </p>
      )}
      {!result && lastAttempt && (
        <p className="mt-3 text-xs text-slate-500">Latest attempt: {lastAttempt.score}% · {lastAttempt.passed ? "Passed" : "Not passed"}</p>
      )}
      <p className="mt-2 text-xs text-slate-500">
        {quiz.maxAttempts > 0
          ? `Attempts used: ${currentAttemptsUsed}/${quiz.maxAttempts} · Remaining: ${attemptsRemaining}`
          : `Attempts used: ${currentAttemptsUsed} · Unlimited attempts`}
      </p>
      {alreadyPassed && <p className="mt-3 text-sm font-semibold text-green-700 dark:text-green-300">This quiz is already passed.</p>}
      {!alreadyPassed && isAttemptLimitReached && <p className="mt-3 text-sm font-semibold text-amber-800 dark:text-amber-300">No attempts remain. Contact your instructor if you need another attempt.</p>}
      <form onSubmit={submit} className="mt-4 space-y-5">
        {quiz.questions.map((question, index) => (
          <fieldset key={question._id} className="space-y-2">
            <legend className="font-semibold">{index + 1}. {question.prompt}</legend>
            {question.options.map((option, optionIndex) => (
              <label key={`${question._id}-${optionIndex}`} className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300">
                <input type="radio" disabled={isQuizUnavailable} name={`quiz-${lessonId}-${question._id}`} value={optionIndex} checked={answers[question._id] === optionIndex} onChange={() => setAnswers((current) => ({ ...current, [question._id]: optionIndex }))} className="mt-1 accent-green-600" />
                <span>{option}</span>
              </label>
            ))}
          </fieldset>
        ))}
        {!isQuizUnavailable && <button type="submit" disabled={isSubmitting} className="rounded-xl bg-green-500 px-4 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-60">{isSubmitting ? "Submitting..." : "Submit quiz"}</button>}
      </form>
    </section>
  );
}

function CourseFact({ icon: Icon, label, value }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/50">
      <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400"><Icon size={16} /> {label}</div>
      <p className="mt-2 font-bold text-slate-950 dark:text-white">{value}</p>
    </div>
  );
}

export default CourseDetails;
