export const byId = (id) => document.getElementById(id)

export function element(tag, className, content) {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (Array.isArray(content)) node.append(...content)
    else if (content !== undefined) node.textContent = content
    return node
}
