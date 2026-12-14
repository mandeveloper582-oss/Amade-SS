import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { BookOpen, Clock3, GraduationCap, LogOut, Search } from "lucide-react";
import ThemeSelector from "../components/ThemeSelector";
import { useStudentAuth } from "../context/studentAuthContextValue";
import api, { resolveMediaUrl } from "../services/api";

function StudentCourses() {
  const { user, isLoading: isAuthLoading, logout } = useStudentAuth();
  const navigate = useNavigate();
  const [courses, setCourses] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [courseReload, setCourseReload] = useState(0);
  const [error, setError] = useState("");
  const [continuingId, setContinuingId] = useState(null);
  const [courseSearch, setCourseSearch] = useState("");
  const [learningHistory, setLearningHistory] = useState([]);
  const [isHistoryLoading, setIsHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPages, setHistoryPages] = useState(1);
  const [historyRetry, setHistoryRetry] = useState(0);

  useEffect(() => {
    if (!user) return undefined;

    const loadCourses = async () => {
      setIsLoading(true);
      setError("");

      try {
        const response = await api.get("/enrollments/my-courses");
        setCourses(response.data.data || []);
      } catch (requestError) {
        setError(requestError.response?.data?.message || "Your enrolled courses could not be loaded.");
      } finally {
        setIsLoading(false);
      }
    };

    loadCourses();
    return undefined;
  }, [courseReload, user]);

  useEffect(() => {
    if (!user) return undefined;
    let active = true;

    const loadHistory = async () => {
      setIsHistoryLoading(true);
      setHistoryError("");
      try {
        const response = await api.get(`/students/learning-history?page=${historyPage}&limit=10`, {
          authTokenKey: "amade_student_token",
        });
        if (active) {
          const activities = response.data.data.activities || [];
          setLearningHistory((current) => historyPage === 1 ? activities : [...current, ...activities]);
          setHistoryPages(response.data.data.pagination.pages || 1);
        }
      } catch (requestError) {
        if (active) {
          setHistoryError(requestError.response?.data?.message || "Learning history could not be loaded.");
        }
      } finally {
        if (active) setIsHistoryLoading(false);
      }
    };

    loadHistory();
    return () => {
      active = false;
    };
  }, [historyPage, historyRetry, user]);

  if (isAuthLoading) {
    return <div className="grid min-h-screen place-items-center text-slate-600">Restoring secure session...</div>;
  }

  if (!user) {
    return <Navigate to="/student/login" replace />;
  }

  const searchTerm = courseSearch.trim().toLowerCase();
  const filteredCourses = courses.filter((enrollment) => {
    const course = enrollment.course;
    if (!course) return false;
    return [
      course.title,
      course.category,
      course.level,
      course.description,
    ].some((value) => String(value || "").toLowerCase().includes(searchTerm));
  });

  const continueLearning = async (enrollment) => {
    const courseId = enrollment.course?._id;
    if (!courseId) return;

    const lessonId = enrollment.currentLesson?._id;
    setContinuingId(enrollment._id);
    setError("");
    try {
      if (lessonId) {
        await api.put(
          `/enrollments/${enrollment._id}/progress`,
          { currentLesson: lessonId },
          { authTokenKey: "amade_student_token" },
        );
      }
      const lessonTarget = lessonId
        ? `?lesson=${lessonId}#lesson-${lessonId}`
        : "";
      navigate(`/academy/${courseId}${lessonTarget}`);
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Your learning position could not be restored.");
    } finally {
      setContinuingId(null);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="border-b border-slate-200 bg-white/80 backdrop-blur dark:border-slate-800 dark:bg-slate-950/80">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <div>
            <p className="text-sm font-bold uppercase tracking-[0.18em] text-green-700 dark:text-green-400">Student portal</p>
            <h1 className="mt-1 text-2xl font-black">My courses</h1>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3">
            <ThemeSelector />
            <Link to="/student/dashboard" className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">Dashboard</Link>
            <Link to="/academy" className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">Explore courses</Link>
            <button onClick={logout} className="inline-flex items-center gap-2 rounded-xl bg-slate-950 px-4 py-2 text-sm font-bold text-white dark:bg-green-500 dark:text-slate-950">
              <LogOut aria-hidden="true" size={16} /> Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {error && <div role="alert" className="mb-6 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">{error}</div>}

        {!isLoading && courses.length > 0 && (
          <label className="mb-5 flex max-w-xl items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            <Search aria-hidden="true" size={18} />
            <span className="sr-only">Search your courses</span>
            <input
              type="search"
              value={courseSearch}
              onChange={(event) => setCourseSearch(event.target.value)}
              placeholder="Search your courses by title, category, or level"
              className="w-full bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400 dark:text-white"
            />
          </label>
        )}

        {isLoading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">Loading your enrolled courses...</div>
        ) : error && !courses.length ? (
          <section className="rounded-2xl border border-slate-200 bg-white px-6 py-10 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-xl font-extrabold">Courses could not be loaded</h2>
            <button type="button" onClick={() => setCourseReload((reload) => reload + 1)} className="mt-4 rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold dark:border-slate-700">Retry</button>
          </section>
        ) : courses.length ? (
          filteredCourses.length ? (
            <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {filteredCourses.map((enrollment) => {
              const course = enrollment.course;
              return (
                <article key={enrollment._id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
                  {course.thumbnail ? (
                    <img src={resolveMediaUrl(course.thumbnail)} alt="" className="h-40 w-full object-cover" />
                  ) : (
                    <div className="flex h-40 items-center justify-center bg-gradient-to-br from-green-100 via-white to-slate-100 text-slate-900 dark:from-green-950 dark:via-slate-900 dark:to-slate-950 dark:text-white">
                      <BookOpen aria-hidden="true" size={42} className="text-green-600 dark:text-green-400" />
                    </div>
                  )}

                  <div className="p-5">
                    <div className="flex items-center justify-between gap-4">
                      <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.15em] ${enrollment.status === "completed" ? "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300" : "bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300"}`}>{enrollment.status}</span>
                      <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{course.level || "Level not set"}</span>
                    </div>

                    <h2 className="mt-4 text-xl font-extrabold text-slate-900 dark:text-white">{course.title}</h2>
                    <p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">{course.category || "General"}</p>
                    <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{course.instructor?.name ? `Instructor: ${course.instructor.name}` : "AMADE Academy"}</p>
                    <p className="mt-2 line-clamp-3 text-sm leading-6 text-slate-600 dark:text-slate-300">{course.description}</p>
                    <dl className="mt-4 grid grid-cols-2 gap-3 text-xs text-slate-600 dark:text-slate-300">
                      <div><dt className="font-semibold text-slate-500">Enrolled</dt><dd className="mt-1">{enrollment.enrolledAt ? new Date(enrollment.enrolledAt).toLocaleDateString() : "Date unavailable"}</dd></div>
                      <div><dt className="font-semibold text-slate-500">Lessons</dt><dd className="mt-1">{enrollment.completedLessonCount ?? 0} / {enrollment.requiredLessonCount ?? 0} completed</dd></div>
                      <div><dt className="font-semibold text-slate-500">Current module</dt><dd className="mt-1">{enrollment.currentModule?.title || "Not started"}</dd></div>
                      <div><dt className="font-semibold text-slate-500">Current lesson</dt><dd className="mt-1">{enrollment.currentLesson?.title || "Not started"}</dd></div>
                      <div className="col-span-2"><dt className="font-semibold text-slate-500">Last learning activity</dt><dd className="mt-1">{enrollment.lastActivityAt ? new Date(enrollment.lastActivityAt).toLocaleString() : "No learning activity recorded"}</dd></div>
                    </dl>

                    <div className="mt-5 flex items-center justify-between text-sm text-slate-600 dark:text-slate-300">
                      <span className="inline-flex items-center gap-2"><GraduationCap aria-hidden="true" size={16} /> Progress</span>
                      <span className="font-bold tabular-nums">{enrollment.progress ?? 0}%</span>
                    </div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                      <div className="h-full rounded-full bg-green-500" style={{ width: `${Math.min(100, Math.max(0, enrollment.progress || 0))}%` }} />
                    </div>

                    <button
                      type="button"
                      onClick={() => continueLearning(enrollment)}
                      disabled={continuingId === enrollment._id}
                      className="mt-5 block w-full rounded-xl bg-slate-950 px-3 py-2.5 text-center text-sm font-bold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-green-500 dark:text-slate-950 dark:hover:bg-green-400"
                    >
                      {continuingId === enrollment._id ? "Restoring lesson..." : enrollment.status === "completed" ? "Review course" : "Continue learning"}
                    </button>
                    {enrollment.status === "completed" && (
                      <Link to={`/student/courses/${course._id}/certificate`} className="mt-2 block rounded-xl border border-green-600 px-3 py-2.5 text-center text-sm font-bold text-green-800 transition hover:bg-green-50 dark:text-green-300 dark:hover:bg-green-950/40">
                        View certificate
                      </Link>
                    )}
                  </div>
                </article>
              );
            })}
            </div>
          ) : (
            <p className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">No enrolled courses match “{courseSearch}”. Try a different search.</p>
          )
        ) : (
          <section className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <BookOpen aria-hidden="true" size={36} className="mx-auto text-green-600 dark:text-green-400" />
            <h2 className="mt-4 text-xl font-extrabold">No enrolled courses yet</h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Explore the Academy to find a published course to start learning.</p>
            <Link to="/academy" className="mt-5 inline-flex rounded-xl bg-slate-950 px-5 py-3 text-sm font-bold text-white dark:bg-green-500 dark:text-slate-950">Explore Academy</Link>
          </section>
        )}

        <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6">
          <div className="flex items-center gap-3">
            <Clock3 aria-hidden="true" size={20} className="text-green-600 dark:text-green-400" />
            <div>
              <h2 className="text-xl font-extrabold">Recent learning history</h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Your recent learning activity across enrolled courses.</p>
            </div>
          </div>
          {historyError && <p role="alert" className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200">{historyError}</p>}
          {isHistoryLoading ? (
            <p role="status" className="mt-4 text-sm text-slate-500">Loading learning history...</p>
          ) : learningHistory.length ? (
            <ol className="mt-4 divide-y divide-slate-200 dark:divide-slate-800">
              {learningHistory.map((activity) => {
                const courseId = activity.course?._id;
                const lessonId = activity.lesson?._id;
                const activityLabels = {
                  enrolled: "Enrolled in course",
                  lesson_started: "Continued lesson",
                  lesson_completed: "Completed lesson",
                  quiz_submitted: "Submitted a quiz",
                  bookmark_added: "Bookmarked lesson",
                  bookmark_removed: "Removed lesson bookmark",
                  note_saved: "Saved personal note",
                  course_completed: "Completed course",
                };
                return (
                  <li key={activity._id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold">{activityLabels[activity.activityType] || "Learning activity"}</p>
                      <p className="mt-1 truncate text-sm text-slate-600 dark:text-slate-300">
                        {activity.course?.title || "Course unavailable"}
                        {activity.lesson?.title ? ` · ${activity.lesson.title}` : ""}
                      </p>
                      <time className="mt-1 block text-xs text-slate-500" dateTime={activity.createdAt}>
                        {activity.createdAt ? new Date(activity.createdAt).toLocaleString() : "Time unavailable"}
                      </time>
                    </div>
                    {courseId && lessonId && (
                      <Link
                        to={`/academy/${courseId}?lesson=${lessonId}#lesson-${lessonId}`}
                        className="shrink-0 rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold dark:border-slate-700"
                      >
                        Open lesson
                      </Link>
                    )}
                  </li>
                );
              })}
            </ol>
          ) : historyError ? null : (
            <p className="mt-4 rounded-xl border border-dashed border-slate-300 p-5 text-center text-sm text-slate-500 dark:border-slate-700">
              No learning activity yet. Start or continue a lesson to build your history.
            </p>
          )}
          {!isHistoryLoading && historyError && (
            <button
              type="button"
              onClick={() => {
                setHistoryError("");
                setHistoryRetry((retry) => retry + 1);
              }}
              className="mt-4 rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold dark:border-slate-700"
            >
              Retry loading history
            </button>
          )}
          {!isHistoryLoading && !historyError && historyPage < historyPages && (
            <button
              type="button"
              onClick={() => setHistoryPage((page) => page + 1)}
              className="mt-4 rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold dark:border-slate-700"
            >
              Load more activity
            </button>
          )}
        </section>
      </main>
    </div>
  );
}

export default StudentCourses;
