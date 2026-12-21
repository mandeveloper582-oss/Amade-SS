import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { BookOpen, BriefcaseBusiness, CheckCircle2, ChevronLeft, ChevronRight, Code2 } from "lucide-react";
import { Link } from "react-router-dom";
import Button from "../Button";
import SectionTitle from "../SectionTitle";
import { courses } from "../../data/courses";
import api, { resolveMediaUrl } from "../../services/api";
import { useStudentAuth } from "../../context/studentAuthContextValue";
import { rememberPendingEnrollment } from "../../utils/courseEnrollmentIntent";

const courseIcons = [Code2, BookOpen, BriefcaseBusiness];
const catalogPageSize = 9;
const catalogRequestLimit = 100;

function AcademySection() {
  const { user, isLoading: isAuthLoading } = useStudentAuth();
  const [databaseCourses, setDatabaseCourses] = useState([]);
  const [enrollmentState, setEnrollmentState] = useState(null);
  const [catalogError, setCatalogError] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [level, setLevel] = useState("");
  const [page, setPage] = useState(1);
  const enrollmentUserId = user?._id ? String(user._id) : "";
  const hasEnrollmentState = Boolean(enrollmentUserId && enrollmentState?.userId === enrollmentUserId);
  const enrollments = useMemo(
    () => (hasEnrollmentState ? enrollmentState.enrollments : []),
    [enrollmentState, hasEnrollmentState],
  );
  const isLoadingEnrollments = Boolean(!isAuthLoading && user && !hasEnrollmentState);
  const enrollmentError = hasEnrollmentState ? enrollmentState.error : "";

  useEffect(() => {
    if (isAuthLoading) return undefined;
    if (!user?._id) return undefined;

    let active = true;
    const controller = new AbortController();
    api.get("/enrollments/my-courses", {
      authTokenKey: "amade_student_token",
      signal: controller.signal,
    })
      .then(({ data }) => {
        if (active) {
          setEnrollmentState({
            userId: String(user._id),
            enrollments: data.data || [],
            error: "",
          });
        }
      })
      .catch((requestError) => {
        if (active && requestError.name !== "CanceledError") {
          setEnrollmentState({
            userId: String(user._id),
            enrollments: [],
            error: requestError.response?.data?.message || "Your enrollment status could not be checked.",
          });
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [isAuthLoading, user]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    const loadCatalog = async () => {
      setIsLoading(true);
      setCatalogError("");
      try {
        const firstResponse = await api.get("/courses", {
          params: { page: 1, limit: catalogRequestLimit },
          signal: controller.signal,
        });
        const firstPage = firstResponse.data.data;
        const allCourses = firstPage?.data || [];
        const pageCount = firstPage?.pagination?.pages || 1;
        const remainingPages = await Promise.all(
          Array.from({ length: Math.max(0, pageCount - 1) }, (_, index) =>
            api.get("/courses", {
              params: { page: index + 2, limit: catalogRequestLimit },
              signal: controller.signal,
            }),
          ),
        );
        allCourses.push(...remainingPages.flatMap((response) => response.data.data?.data || []));
        if (active) setDatabaseCourses(allCourses);
      } catch (requestError) {
        if (active && requestError.name !== "CanceledError") {
          setCatalogError("The live course catalog is unavailable. Showing the existing Academy information.");
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };

    loadCatalog();
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const allCourses = useMemo(() => {
    const databaseTitles = new Set(databaseCourses.map((course) => course.title?.trim().toLowerCase()));
    return [
      ...databaseCourses.map((course) => ({ ...course, isDatabaseCourse: true })),
      ...courses
        .filter((course) => !databaseTitles.has(course.title.trim().toLowerCase()))
        .map((course) => ({ ...course, isDatabaseCourse: false })),
    ];
  }, [databaseCourses]);
  const categories = useMemo(
    () => [...new Set(allCourses.map((course) => course.category).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [allCourses],
  );
  const levels = useMemo(
    () => [...new Set(["Beginner", "Intermediate", "Advanced", ...allCourses.map((course) => course.level).filter(Boolean)])]
      .sort((a, b) => a.localeCompare(b)),
    [allCourses],
  );
  const filteredCourses = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    return allCourses.filter((course) => {
      const searchableText = [
        course.title,
        course.description,
        course.category,
        course.level,
        ...(course.technologies || []),
      ].filter(Boolean).join(" ").toLowerCase();
      const courseLevels = course.level?.toLowerCase().split(/\s*(?:,|\/|&|\bto\b)\s*/) || [];
      const normalizedLevel = level.toLowerCase();
      return (!normalizedSearch || searchableText.includes(normalizedSearch))
        && (!category || course.category === category)
        && (!level || course.level?.toLowerCase() === normalizedLevel || courseLevels.includes(normalizedLevel));
    });
  }, [allCourses, category, level, search]);
  const pageCount = Math.max(1, Math.ceil(filteredCourses.length / catalogPageSize));
  const pageCourses = filteredCourses.slice((page - 1) * catalogPageSize, page * catalogPageSize);
  const enrollmentByCourseId = useMemo(() => new Map(
    enrollments.map((enrollment) => [String(enrollment.course?._id || enrollment.course || ""), enrollment]),
  ), [enrollments]);

  const updateFilter = (setter, value) => {
    setter(value);
    setPage(1);
  };

  return (
    <section className="bg-slate-950 py-24 text-white">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionTitle
          eyebrow="AMADE Academy"
          title="Learn. Practice. Build. Grow."
          description="Practical learning designed to help students and aspiring professionals develop useful skills in technology and entrepreneurship."
        />

        {catalogError && <p role="status" className="mt-8 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">{catalogError}</p>}
        {enrollmentError && user && <p role="alert" className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">{enrollmentError} Select a course to check your access.</p>}

        <div className="mt-10 grid gap-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(12rem,0.5fr)_minmax(12rem,0.5fr)]">
          <label className="text-sm font-semibold text-slate-300">
            Search courses
            <input
              type="search"
              value={search}
              onChange={(event) => updateFilter(setSearch, event.target.value)}
              placeholder="Title, topic, or technology"
              className="mt-2 w-full rounded-xl border border-white/15 bg-slate-900 px-3 py-2.5 text-white placeholder:text-slate-500"
            />
          </label>
          <label className="text-sm font-semibold text-slate-300">
            Category
            <select value={category} onChange={(event) => updateFilter(setCategory, event.target.value)} className="mt-2 w-full rounded-xl border border-white/15 bg-slate-900 px-3 py-2.5 text-white">
              <option value="">All categories</option>
              {categories.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label className="text-sm font-semibold text-slate-300">
            Level
            <select value={level} onChange={(event) => updateFilter(setLevel, event.target.value)} className="mt-2 w-full rounded-xl border border-white/15 bg-slate-900 px-3 py-2.5 text-white">
              <option value="">All levels</option>
              {levels.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
        </div>

        {isLoading && <p role="status" className="mt-8 text-center text-slate-300">Loading courses...</p>}
        {!isLoading && filteredCourses.length === 0 && <p className="mt-8 rounded-2xl border border-white/10 p-8 text-center text-slate-300">No courses match these filters.</p>}

        <div className="mt-8 grid gap-6 md:grid-cols-2 xl:grid-cols-3">
          {pageCourses.map((course, index) => {
            const Icon = courseIcons[index % courseIcons.length];
            const isPublished = course.status === "published"
              && (course.isDatabaseCourse ? course.isPublished === true : course.isPublished !== false);
            const isInformationOnly = !course.isDatabaseCourse && isPublished;
            const courseId = course._id || course.id;
            const enrollment = course.isDatabaseCourse
              ? enrollmentByCourseId.get(String(courseId))
              : null;
            const isEnrolled = ["active", "completed"].includes(enrollment?.status);
            const isComingSoon = course.status === "coming_soon";
            const isCheckingEnrollment = isAuthLoading || Boolean(user && isLoadingEnrollments);
            const courseHref = `/academy/${courseId}`;
            const savedLessonId = enrollment?.currentLesson?._id || enrollment?.currentLesson;
            const actionHref = !course.isDatabaseCourse
              ? courseHref
              : isEnrolled && savedLessonId
                ? `${courseHref}?lesson=${savedLessonId}#lesson-${savedLessonId}`
                : isEnrolled
                  ? courseHref
                  : user
                    ? `${courseHref}?enroll=1`
                    : "/student/login";

            return (
              <motion.article
                key={`${course.isDatabaseCourse ? "database" : "static"}-${courseId}`}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.35 }}
                transition={{ duration: 0.45, delay: index * 0.08 }}
                whileHover={{ y: -6 }}
                className="rounded-3xl border border-white/10 bg-white/[0.05] p-7 backdrop-blur transition-all duration-300"
              >
                <Link
                  to={courseHref}
                  aria-label={`View ${course.title} details`}
                  className="block rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-green-400"
                >
                  {course.thumbnail && <img src={resolveMediaUrl(course.thumbnail)} alt="" className="mb-6 h-40 w-full rounded-2xl object-cover" />}
                  <div className="flex items-center justify-between">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-green-500 text-slate-950">
                      <Icon size={23} />
                    </div>
                    <span className={`rounded-full px-3 py-1.5 text-xs font-bold ${isPublished && !isInformationOnly ? "bg-green-500 text-slate-950" : "bg-amber-400/10 text-amber-300"}`}>
                      {isComingSoon
                        ? "Coming Soon"
                        : isPublished
                          ? (isInformationOnly ? "Information only" : "Published")
                          : "Unavailable"}
                    </span>
                  </div>
                  <h3 className="mt-7 text-xl font-bold text-white">{course.title}</h3>
                  <p className="mt-3 leading-7 text-slate-400">{course.description}</p>
                  <div className="mt-6 flex items-center gap-2 text-sm text-slate-300">
                    <CheckCircle2 size={16} className="text-green-400" />
                    {course.category}
                  </div>
                </Link>

                <div className="mt-6 flex items-center justify-between">
                  <div className="text-xs uppercase tracking-[0.14em] text-slate-400">
                    <span className="block">{course.duration}</span>
                    {course.price > 0 && <span className="mt-1 block normal-case">${course.price}</span>}
                    {course.instructor?.name && <span className="mt-1 block normal-case">Instructor: {course.instructor.name}</span>}
                  </div>
                  {isComingSoon ? (
                    <span aria-disabled="true" className="text-xs font-bold uppercase tracking-[0.14em] text-amber-300">Coming Soon</span>
                  ) : isPublished && course.isDatabaseCourse && isCheckingEnrollment ? (
                    <span role="status" className="text-xs font-bold text-slate-300">Checking enrollment...</span>
                  ) : isPublished ? (
                    <Button
                      to={actionHref}
                      state={!user && course.isDatabaseCourse
                        ? { redirectTo: courseHref, enrollCourse: courseId }
                        : undefined}
                      onClick={!user && course.isDatabaseCourse
                        ? () => rememberPendingEnrollment(courseId)
                        : undefined}
                      variant="primary"
                      icon={false}
                      className="px-4 py-2.5 text-xs"
                    >
                      {isInformationOnly
                        ? "View Details"
                        : enrollmentError && user
                          ? "View Course"
                          : isEnrolled
                            ? (enrollment.status === "completed" ? "Review Course" : "Continue Learning")
                            : "Enroll Now"}
                    </Button>
                  ) : (
                    <span className="text-xs font-bold uppercase tracking-[0.14em] text-slate-400">Unavailable</span>
                  )}
                </div>
              </motion.article>
            );
          })}
        </div>

        {!isLoading && filteredCourses.length > catalogPageSize && (
          <nav aria-label="Course catalog pagination" className="mt-8 flex items-center justify-center gap-4">
            <button type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page <= 1} aria-label="Previous courses page" className="grid size-10 place-items-center rounded-lg border border-white/20 text-white disabled:cursor-not-allowed disabled:opacity-40">
              <ChevronLeft aria-hidden="true" size={18} />
            </button>
            <span className="text-sm text-slate-300">Page {page} of {pageCount}</span>
            <button type="button" onClick={() => setPage((current) => Math.min(pageCount, current + 1))} disabled={page >= pageCount} aria-label="Next courses page" className="grid size-10 place-items-center rounded-lg border border-white/20 text-white disabled:cursor-not-allowed disabled:opacity-40">
              <ChevronRight aria-hidden="true" size={18} />
            </button>
          </nav>
        )}

        <div className="mt-10">
          <Button to="/academy">Explore Academy</Button>
        </div>
      </div>
    </section>
  );
}

export default AcademySection;