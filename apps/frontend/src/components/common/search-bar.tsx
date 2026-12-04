interface SearchBarProps {
	searchQuery: string;
	setSearchQuery: (query: string) => void;
	placeholder?: string;
	className?: string;
}

export function SearchBar({
	searchQuery,
	setSearchQuery,
	placeholder,
	className,
}: SearchBarProps) {
	return (
		<div className="relative">
			<input
				type="text"
				value={searchQuery}
				onChange={(e) => setSearchQuery(e.target.value)}
				placeholder={placeholder}
				className={`bg-worklyst-surface border border-worklyst-border rounded-lg px-4 py-3 text-sm 
					text-worklyst-text font-medium placeholder:text-worklyst-text-sub focus:outline-none focus:border-primary-500 shadow-sm transition-colors ${className || ""}`}
			/>
		</div>
	);
}
